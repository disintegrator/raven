# Asking for a review from a terminal

> This is the TypeScript reference. For the Blood program see the [current guide](../blood/docs/cli.md).

`raven review` opens the review in a browser and waits for an answer. It is for use
by you, or by an agent that wants you to look at what it changed.

```sh
raven review                    # the repository you are in, uncommitted work included
raven review ../feature-tree    # another checkout or worktree
raven review --base origin/dev  # against another base
```

It prints where the page is, then waits:

```
raven: review of "Add widgets" (9 files, +1,249 -20 against origin/main)
  https://box.example.ts.net:7283/r/Xk3…/?t=…
    on your tailnet
  http://127.0.0.1:7283/r/Xk3…/?t=…
    on this machine
Waiting for an answer in the browser. Ctrl+C stops waiting; the page stays open.
```

In the page, a bar says a command is waiting. Review as usual: mark what you have read, comment on
lines. Then press **Answer**:

- with comments written, **Send N comments** prints them in the terminal;
- with none, **Approve with no comments** prints one sentence saying so.

The command ends with your answer. The page does not: there is more to read, and the next time the
command is run for that checkout it comes back to the same page, at the same address.

**You do not have to catch the command.** If it has ended (an agent's tool call ran out of time),
or has not been run yet, the buttons read **Send N comments when asked** and **Approve with no
comments when asked**: your answer is kept, and the next command that asks gets it at once. A bar
says so, with **Take it back**.

Your marks and comments are saved with the review, not with the page. `raven serve` shows the
same ones: both save a review under its pull request, which the command learns from GitHub
through `gh`, and under its branch when there is none.

**To hand the review to somebody**, press **Share** in the page, or run `raven share`: one file
with the change, your comments and your side trips, which opens in any browser and can come back
with its reader's comments (`docs/sharing.md`).

## The background process

The page is not served by the command. The first `raven review` starts a background process that
serves every review's page, and it goes on after the command:

- language servers stay loaded from one review to the next;
- a page keeps its address for as long as the process runs;
- a command that is ended comes back to the same page.

It ends by itself when no review is open in a browser and no command has waited for 30 minutes
(`idle` under `[web]` in the settings), and its language servers end with it.

```sh
raven background          # is it running, since when, which reviews are open and where
raven background stop     # end it now, with its pages and language servers
```

`raven review --no-background` serves one review from the command itself: the page ends with the
command, and an answer ends both.

## What the command prints

The answer goes to standard output, and nothing else does. The lines about where the page is go to
standard error.

| Answer | Printed | Exit code |
|---|---|---|
| Comments | The comments as Markdown: grouped by file, each with its line and the code it is about | 0 |
| Approval | `The reviewer approved this change with no comments.` | 0 |
| None (stopped waiting, or `--wait` ran out) | One sentence saying so, and where the page still is | 3 |

With `--json` the output is one record:

```json
{
  "decision": "commented",
  "message": "Review comments on the working tree (against origin/main): 1 comment in 1 file. …",
  "comments": [{ "path": "b.txt", "line": 1, "side": "new", "body": "Is this file needed?", "quote": "new" }],
  "review": { "title": "Add widgets", "pullRequest": 12, "base": "origin/main", "head": "the working tree", "files": 9, "additions": 1249, "deletions": 20, "url": "https://box.example.ts.net:7283/r/Xk3…/?t=…" }
}
```

`decision` is `commented`, `approved` or `none`.

## For an agent

An agent whose host speaks the Model Context Protocol can ask through tools instead: `raven mcp`
(`docs/mcp.md`). What follows is for an agent that runs the command.

- A person may take a long time. Run the command where it can outlast a tool call's time limit (in
  the background), or give it `--wait <minutes>`. When it ends with no answer, nothing is lost: the
  page is still there, and running the command again waits on the same page, or returns at once with
  an answer given meanwhile.
- The link must reach the person while the command is still waiting: read it from the command's
  standard error as soon as it appears, and show it. It is the same link each time for a checkout,
  for as long as the background process runs.
- Act on `commented` by addressing each comment; `approved` means there is nothing to address;
  `none` means nobody has answered yet, not that the change is fine.

## From another machine

The page listens only on the machine the command runs on. When that is not the machine your browser
is on, publish it over your tailnet:

```sh
raven review --tailscale
```

or once, in the settings file (`docs/settings.md`):

```toml
[web]
tailscale = true
```

The background process then runs `tailscale serve` for as long as it runs itself, for all its pages,
and takes them down when it ends. Only devices on your tailnet can reach them. `--no-tailscale`
leaves a review off the tailnet when nothing has published the process yet.

## What keeps the page yours

The page can start language servers and change rules files, so its server answers only the page it
gave out: the link carries a key made for that page, every call from the page carries it too, and
requests from other sites, or under other names, are refused. Each page has its own key. Treat a
link as you would a password for as long as the background process runs; after that it opens
nothing. Commands reach the process through a socket in a folder that only you can enter.

## Options

| Option | Meaning |
|---|---|
| `DIRECTORY`, `--dir` | The repository or worktree to review (default: where you are) |
| `--base <ref>` | Review against this branch or commit (default: the pull request's base, else the default branch) |
| `--head <ref>` | Review this commit instead of the working tree |
| `--title <text>` | Name the review this |
| `--tailscale`, `--no-tailscale` | Publish over the tailnet, or not (default: `web.tailscale` in the settings) |
| `--open`, `--no-open` | Open a browser on this machine, or not (default: when it has one and the page is not published) |
| `--wait <minutes>` | End with no answer after this long (default: wait until answered) |
| `--no-pr` | Do not ask GitHub for the branch's pull request |
| `--json` | Print one JSON record |
| `--no-background` | Serve the page from this command, with no background process |
| `--port <n>` | With `--no-background`: the port on this machine (default: any free one) |

`raven serve` opens the same page with nobody waiting on it: comments are copied as Markdown, and the
page stays up until Ctrl+C.

## Setting it up

Each release on GitHub has one self-contained binary per platform (see `docs/releasing.md`). With
mise, `mise use -g packslip:github.com/disintegrator/raven` puts the right one on your PATH,
checked against the release's signed packslip; or download it from the release, make it executable
and put it on your PATH as `raven`.

From a checkout of this repository, with [Bun](https://bun.com) (`mise install` in the checkout
gets the version it is built with): `bun <checkout>/packages/cli/src/bin.ts review`. To have that
on your PATH as `raven`, put a script like this one there (for example in `~/.local/bin/raven`,
made executable):

```sh
#!/bin/sh
exec bun <checkout>/packages/cli/src/bin.ts "$@"
```

An agent drives raven better when it has been told how: when to hand you the link, what an answer
that has not come yet means, what is yours alone to decide. That is the skill in `skills/raven`.
`raven mcp` hands it to hosts that take skills over MCP; for the others, install it:

```sh
npx skills add disintegrator/raven        # from GitHub
npx skills add <checkout>                 # from a checkout
```

`docs/mcp.md` says more under "The skill".
