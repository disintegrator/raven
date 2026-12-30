# Language servers and settings

A lookup is answered twice. `look_up` searches the text and answers at once. `look_up_precisely` asks a
language server, and its answer takes the place of the first: the right definition among several of one
name, who implements it, what it is, and where it comes from when it is not in the checkout. The review
never waits for a server, and needs none.

```sh
raven config                     # the settings file, what is wrong in it, what is in effect
raven servers --start            # the servers this change needs: starts them, and says how each stands
raven nav src/a.go:12 Name       # one lookup
raven trust                      # let this repository's own servers run; --revoke, --list
```

## What may run

A review is of code nobody has read yet, so nothing in it decides what runs.

- **Commands come from your settings file.** A command is a program's name or a full path. One relative to a
  folder is refused.
- **A name is looked for on your `PATH`**, but not in entries that are no full path (`.`), nor in any that
  is inside the repository or one of its worktrees, also through a link.
- **What the repository has installed itself** (`node_modules/.bin`, `.venv/bin`, `venv/bin`, up to the top
  of the checkout, then the same in its main checkout) runs only once you allow it for that repository.
- **So do servers that run what a project says just to read it**: `rust-analyzer` (build scripts, macros,
  `.cargo/config.toml`), `typescript-language-server` (the project's own TypeScript) and `pylsp`.
- **mise** gives a server the project's own tool versions, where you allowed the repository. Elsewhere a
  server gets your environment, and any stand-in of mise's on your `PATH` is told to pass over the
  checkout's files. Raven never lets mise install anything.
- **Only you allow it**: with the button in the review, or `raven trust` in a terminal. An agent is refused,
  and a command without a terminal is too. An agent that runs as you can still get around that, as it can
  edit any file of yours: this keeps it from happening by itself.

The answer covers the repository with all its worktrees. It is in `trusted.json` beside the reviews
(`$XDG_STATE_HOME/raven-blood`, usually `~/.local/state/raven-blood`), under the repository's Git directory.
A folder that only claims to belong to that Git directory is not covered, because the repository has to
list it. Taking the answer back stops the servers.

`gopls`, TypeScript 7's `tsc --lsp`, `pyright` and any server you add yourself start without asking. Add only
servers that don't run a project's code, or be aware that yours does.

## The settings file

`$RAVEN_CONFIG`, else `$XDG_CONFIG_HOME/raven/config.toml`, else `~/.config/raven/config.toml`, on macOS too.
It is read again when it changes, and running servers start afresh under it. A mistake is reported, and
leaves that one setting as built in. `RAVEN_LSP=off` turns servers off for one run.

```toml
[lsp]
enabled = true
memory = "16GiB"        # all servers together; 0 for no limit. Default: half the machine's, at most 16 GiB
idle = "15m"            # stop one nobody asks; 0 for never
environment = "auto"    # mise: "auto" where the repository is allowed, "mise" always, "none" never
trust = ["~/code/mine"] # every repository in or under these folders is allowed

[lsp.servers.go]        # changes the built-in row of that name; any other name adds one
enabled = true
languages = ["go"]
roots = ["go.work", "go.mod"]   # the nearest folder with the first of these is the project
command = ["gopls"]             # or commands = [[…], […]], the first that starts is used
env = { GOFLAGS = "-tags=integration" }
options = { }                   # initializationOptions
settings = { }                  # what it gets when it asks for its settings, by section

[languages]
zig = [".zig", "build.zon"]

[web]
port = 7283
idle = "30m"
tailscale = false

[review]
view = "focus"          # "focus", "diff" or "file"
```

Built in, in this order of trying:

| Row | Commands |
| --- | --- |
| `go` | `gopls` |
| `typescript` (with JavaScript) | `tsc --lsp --stdio` (TypeScript 7), `typescript-language-server --stdio` |
| `rust` | `rust-analyzer` |
| `python` | `pyright-langserver --stdio`, `basedpyright-langserver --stdio`, `pylsp` |

## How it works

`raven.engine.Nav` holds the servers of one review. It is linear, so a host that forgets to close it doesn't
compile. Its loop calls `step`, which never waits: it writes what the pipes take, reads what is there, and
gives the answers that came. `Host.handle_with` and `Host.step` put it behind the contract.

- One server for each row and project folder. The page's host starts the three that most changed files need
  when the change opens. An agent's starts one at the first lookup.
- A server is asked about the text under review, whatever the disk has since. On a new `open` it is told
  which files moved. It reads other files from the disk, so it is asked only when the review is of the
  working files, or of the commit that is checked out. Removed lines are looked up by text.
- Columns are UTF-8 bytes in the contract, and UTF-8 or UTF-16 with a server, whichever it chooses.
- What a server names is checked: a place in the checkout is read without following links out of it, what
  Git ignores counts as outside, and of a file outside only code is shown. Hover text is plain text.
- A Go method that sqlc generated is answered with its `-- name:` query first.
- Every request of a server that would change a file or show a dialog is refused.

| Limit | |
| --- | --- |
| To answer the first message | 30 s, then the next command is tried |
| One lookup | 60 s; what came by then is given, with what is missing |
| Missing, failed to start | looked for again after 30 s, 60 s, or `retry_servers` |
| Stops three times in 10 minutes | left alone for 10 minutes |
| Over `memory` alone | stopped, and left alone for 30 minutes |
| Over `memory` together | the one asked longest ago is stopped |
| A message, a file it names | 64 MiB, 2 MiB |
| Places in an answer | 50 definitions, 200 implementations, 400 references |
| To end | it is asked, and after 1.5 s killed with its process group |

A server that Raven can't end, because Raven itself was killed, hears its input close, and has Raven's
process id to watch. Under `raven host` servers stay in the host's process group, for whoever ends that.

## Tests

From the repository root, `(cd blood && blood test engine/nav_tests.blood)` covers framing, columns,
settings, trust and time limits. `./scripts/tool.sh navtest` exercises the built Raven against a real
process with scripted language server responses and failures (`tools/navtest/server.blood`).

For an optional check against an installed native TypeScript 7 server, run
`./scripts/tool.sh navtest typescript /absolute/path/to/tsc`. This is not part of the default gate.
`gopls`, `rust-analyzer` and `pyright` have not been verified here with real installations.
