# Asking for a review from a terminal

`raven review` opens the review in a browser and waits for an answer. It is for use outside Paseo:
by you, or by an agent that wants you to look at what it changed.

```sh
raven review                    # the repository you are in, uncommitted work included
raven review ../feature-tree    # another checkout or worktree
raven review --base origin/dev  # against another base
```

It prints where the page is, then waits:

```
raven: review of "Add widgets" (9 files, +1,249 -20 against origin/main)
  https://box.example.ts.net:43127/?t=…
    on your tailnet
  http://127.0.0.1:43127/?t=…
    on this machine
Waiting for an answer in the browser. Ctrl+C ends the review without one.
```

In the page, a bar says the command is waiting. Review as usual: mark what you have read, comment on
lines. Then press **Answer**:

- with comments written, **Send N comments** prints them in the terminal and ends the review;
- with none, **Approve with no comments** prints one sentence saying so.

The page then says it is closed. Your marks and comments are kept, so the next `raven review` of the
same branch or pull request starts where you left off. So does the Review panel in Paseo: both save a
review under its pull request, which the command learns from GitHub through `gh`, and under its
branch when there is none.

## What the command prints

The answer goes to standard output, and nothing else does. The lines about where the page is go to
standard error.

| Answer | Printed | Exit code |
|---|---|---|
| Comments | The comments as Markdown: grouped by file, each with its line and the code it is about | 0 |
| Approval | `The reviewer approved this change with no comments.` | 0 |
| None (stopped, or `--wait` ran out) | One sentence saying so | 3 |

With `--json` the output is one record:

```json
{
  "decision": "commented",
  "message": "Review comments on the working tree (against origin/main): 1 comment in 1 file. …",
  "comments": [{ "path": "b.txt", "line": 1, "side": "new", "body": "Is this file needed?", "quote": "new" }],
  "review": { "title": "Add widgets", "pullRequest": 12, "base": "origin/main", "head": "the working tree", "files": 9, "additions": 1249, "deletions": 20 }
}
```

`decision` is `commented`, `approved` or `none`.

## For an agent

- A person may take a long time. Run the command where it can outlast a tool call's time limit (in
  the background), or give it `--wait <minutes>` and ask again when it reports no answer.
- The link must reach the person while the command is still waiting: read it from the command's
  standard error as soon as it appears, and show it.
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

The command runs `tailscale serve` for as long as the review lasts and takes the page down when it
ends. Only devices on your tailnet can reach it. `--no-tailscale` turns it off for one run.

## What keeps the page yours

The page can start language servers and change rules files, so its server answers only the page it
gave out: the link carries a key made for that run, every call from the page carries it too, and
requests from other sites, or under other names, are refused. Treat the link as you would a
password for as long as the command runs; after that it opens nothing.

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
| `--port <n>` | The port on this machine (default: any free one) |
| `--json` | Print one JSON record |

`raven serve` opens the same page with nobody waiting on it: comments are copied as Markdown, and the
page stays up until Ctrl+C.

There is no install step yet. The command is run from a checkout of this repository, on Node 24 or
later: `node <checkout>/packages/cli/src/bin.ts review`. To have `raven` on your PATH, for you and
for agents, put a script like this one there:

```sh
#!/bin/sh
exec node <checkout>/packages/cli/src/bin.ts "$@"
```
