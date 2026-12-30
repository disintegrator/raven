# The command

`raven` is one program with everything in it: the review page, the agents' skill and the server. It needs
Git, and nothing else at run time. `raven --help` lists the commands, `raven COMMAND --help` what each takes.

| | |
| --- | --- |
| `review [DIRECTORY]` | Opens the review in a browser, waits for the answer and prints it |
| `serve [DIRECTORY]` | Opens it with nobody waiting, until Ctrl+C |
| `background [status\|stop]` | What serves the pages between commands |
| `summary [DIRECTORY]`, `rules` | What there is to review; which files are left out |
| `share`, `import` | One file for somebody else, and their comments back ([sharing](sharing.md)) |
| `nav`, `servers`, `trust`, `config` | Lookups, language servers, settings ([lookups](nav.md)) |
| `mcp`, `host`, `reply`, `snapshot` | For agents and other programs ([the host](host.md)) |

## Asking for a review

```sh
raven review                       # the checkout you are in, uncommitted work included
raven review ../feature --base dev
```

Where the page is goes to standard error. **Standard output has the answer and nothing else.**

| Answer | Printed | Exit |
| --- | --- | --- |
| Comments, or questions | The text that the reviewer agreed to | 0 |
| Approval | One sentence, which names the commit or tree that was reviewed | 0 |
| None: stopped, or `--wait` ran out | A sentence that says so, and where the page is | 3 |
| It couldn't be asked | Nothing. Why is on standard error | 1, or 2 for a wrong flag |

With `--json` it is one record: `decision` (`commented`, `approved`, `asked` or `none`), `message`,
`comments` (`path`, `line`, `end_line`, `side`, `body`, `quote`, `author?`), `questions`, and `review`
(`title?`, `base`, `head`, `files`, `additions`, `deletions`, `url?`). `raven reply ID TEXT` answers a question;
the text may come on standard input.

| Option | |
| --- | --- |
| `DIRECTORY` or `--repo` | A folder in the checkout. Default: where you are |
| `--base REV`, `--head REV` | Default: the pull request's base, else what the branch builds on; the working files |
| `--no-pr` | Don't ask GitHub, through `gh`, for the pull request |
| `--title TEXT` | Default: the pull request's title |
| `--wait MINUTES` | End with no answer after this long. It may have a point: `0.5` |
| `--no-wait` | Print the link and leave |
| `--json` | One JSON record |
| `--open`, `--no-open` | Default: opens a browser if this machine has one, the page isn't on the tailnet and wasn't open |
| `--tailscale`, `--no-tailscale` | Default: `web.tailscale` in the settings |
| `--no-background`, `--port N` | Serve the page from this command, which it then ends with |
| `--state DIR` | Keep reviews there: to try things |

`BROWSER` names the program that opens links; it gets the link as an argument, never through a shell.
`BROWSER=none` says there is none.

**The answer is kept in the review, not in the command.** The reviewer may give it while nobody waits, take it
back, and give another. The next `raven review` or `raven mcp` for that checkout gets it at once. It counts as
sent only once the command has printed it: one that is killed before, or whose output nobody reads, leaves it
for the next. An approval is compared with the checkout when it is handed over. If something changed since, it
is not handed over, and the page says so.

## The background process

The first command that needs a page starts it, and it outlives the command. It ends by itself when no page is
open and no command has waited for half an hour (`web.idle`), or with `raven background stop`. Marks, comments
and answers are in the store and stay; the links end with it.

```
raven review ── socket in a folder only you can enter ──┐
browser ── HTTP and a WebSocket on 127.0.0.1 ── background process ── a process for each review
```

- **One page for a checkout** and what was asked of it (base, head, state folder). Asking again gives the same link.
- **One process for each review**, started with its first page. It keeps its language servers while the page is
  loaded again. If one fails, the others and the background process go on, and loading its page starts another.
- **The newest tab has the review.** The one before says that it was opened elsewhere.
- **Nothing is left behind.** A review's process ends when its socket does, so also when the background process
  is killed outright. `serve` and `--no-background` have a server of their own, which ends when they do, however
  they end. A socket that a killed process left is taken over.
- **One at a time.** One that is ending holds a lock until its reviews, its port and the tailnet are let go of: a few
  seconds at most. The next waits for that, and `raven background stop` returns only then.
- After an update, one that has no page open and nobody waiting makes way for the new program. Otherwise it is
  used, and the command says so.
- It uses `web.port` (7283), or another when that is taken, and then says that the address won't last.

The socket and a lock are in `$XDG_RUNTIME_DIR/raven-blood`, or `run/` in the state folder. What the process says
goes to `background.log` in the state folder, written afresh by each.

## Who can reach a page

- It listens on 127.0.0.1. **The link holds a key of its own, 192 random bits: treat it as a password.**
- A request has to name the server by an address it was given out under, or it gets 403: a site can't have its
  own name lead here. A socket opens only to a page of that same address.
- What is accepted is `GET` without a body, heads up to 16 KiB, and messages up to 1 MiB. Anything malformed
  ends the connection.
- The review's page is in a frame without an origin. Its policy lets it load nothing and connect to nothing: it
  has one port, which carries lines to the review's own process. It can't reach the browser's storage, other
  sites or the page around it. That one can't be framed.
- A page can do only what is a reviewer's. The review's process refuses the rest, whoever writes to the socket.
- What compares, and where, was settled by the command. It isn't on any command line, where others on the
  machine could read it.

### From another machine

`--tailscale`, or `tailscale = true` under `[web]` in the settings, has the background process run
`tailscale serve` in the foreground, for all its pages and for as long as it runs. Only devices on the tailnet
reach it, over HTTPS, and the link's key still counts. When Tailscale won't, the page is on this machine alone
and the command says why.

To avoid publishing whatever takes the port next, Raven stops `tailscale serve` before releasing the port
on an orderly shutdown. After a crash there is a short window before it stops. A small process
of its own, `raven background tailnet`, watches over it and ends it as soon as the background process is gone,
also when that was killed outright: it is asked to end, as Ctrl+C would, and killed with all it started after a
second. If the watching process is killed instead, the background process ends `tailscale serve` and says that
the page is no longer on the tailnet. Only when both are killed at the same moment is it left: then end it yourself.

## Building it

```sh
./scripts/tool.sh pagebuild                                  # the page
./scripts/tool.sh ship embed [-o FILE] [--version X]         # the program with page, skill and version in it
```

`ship embed` copies the workspace to `blood/out/stage` and writes the texts there as string literals in
`app/page_text.blood`. The checkout stays as it is. `blood build raven.main` works too: that program has no page,
and reads the file in `RAVEN_PAGE` (and the skill in `RAVEN_SKILL`), for working on them.

| File in `app/` | |
| --- | --- |
| `main.blood` | The commands |
| `review.blood`, `background.blood`, `look.blood` | `review` and `serve`; `background` and `reply`; `summary` and `rules` |
| `open.blood` | `raven.open_page`: finds or starts the background process and gives the link. For `mcp` too |
| `control.blood` | The socket: where it is, and what is said over it |
| `server.blood` | The background process: one loop over all connections |
| `review_process.blood` | A review's own process |
| `http.blood`, `socket.blood`, `outer.blood`, `tailnet.blood` | Request heads; WebSocket frames; the page around the frame; Tailscale |

## Tests

From the repository's root, against the built program, in folders of their own with stand-ins for `gh` and
`tailscale`. `RAVEN_BIN` names another program than `blood/out/raven`, as a whole path.

```sh
./scripts/tool.sh clitest      # commands, HTTP and sockets, answers, what is left when something is killed
./scripts/tool.sh clitest browser     # the page in Chrome, with the command that waits for it
```

## Not here

- Windows.
- A list of open reviews in the browser. `raven background` prints one.
- Reviewing a pull request by its address, without a checkout.
