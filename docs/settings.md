# Settings

Settings are one TOML file that belongs to you. Nothing in a repository under review can change
it, and no host (Paseo or any other) owns it.

| Where | When |
|---|---|
| `$RAVEN_CONFIG` | when set: any file, to try settings out |
| `$XDG_CONFIG_HOME/raven/config.toml` | when `XDG_CONFIG_HOME` is set |
| `~/.config/raven/config.toml` | otherwise, on macOS too |

With no file, the built-in settings are in use. The file is read again whenever it changes; running
language servers stop and start again under the new settings. A mistake is reported (in the Lookups
sheet of the review, and by the `config` command) and leaves that one setting at its built-in value.

`RAVEN_LSP=off` in the environment turns language servers off for one run, whatever the file says.

## Everything the file can say

```toml
[lsp]
enabled = true            # false: every lookup is a text search
memory = "16GiB"          # all servers together; 0 for no limit
idle = "15m"              # stop a server nobody has asked anything for this long; 0 for never
environment = "auto"      # "auto", "mise" or "none"; see below
trust = []                # folders whose repositories may run their own tools; see below

# A row for each language server. The name after "servers." is yours to choose;
# go, typescript, rust and python are built in, and a row with one of those names changes it.
[lsp.servers.go]
enabled = true                       # false removes a built-in row
languages = ["go"]                   # which files it serves, by language
roots = ["go.work", "go.mod"]        # files that mark a project folder
command = ["gopls"]                  # the program and its arguments
# commands = [["gopls"], ["/opt/gopls/bin/gopls"]]   # or several, tried in order
env = { GOFLAGS = "-tags=integration" }              # extra environment for the server
options = { }                        # sent when it starts (LSP initializationOptions)
settings = { }                       # given when it asks (LSP workspace/configuration), by section

[languages]
zig = [".zig", ".zon"]               # a language, and the file endings or whole file names in it

[web]
tailscale = false                    # true: publish review pages over your tailnet; see below
port = 7283                          # where the background process serves review pages
idle = "30m"                         # it ends after this long with no page open and no command waiting

[review]
view = "focus"                       # the view a file's code opens in: "focus", "diff" or "file"; see below
```

Every key is optional. A row for a built-in server keeps the built-in value of whatever it leaves
out, so this is a whole file:

```toml
[lsp.servers.go]
command = ["/opt/gopls/bin/gopls"]
```

## How a file gets its server

1. The file's ending gives its language (`.go` is `go`, `.tsx` is `tsx`). `[languages]` adds endings.
2. The first row whose `languages` has it serves the file. Your rows come before the built-in ones.
3. `roots` gives the project folder: for each name in order, the nearest folder that has it, from
   the file's folder up to the repository root. With none found it is the repository root. A name
   may hold a star: `"*.sln"`.
4. One server runs for each row and project folder. The first of `commands` that is installed and
   starts is used.

## The built-in rows

| Row | Languages | Project markers | Commands, in order |
|---|---|---|---|
| `go` | go | `go.work`, `go.mod` | `gopls` |
| `typescript` | typescript, tsx, javascript, jsx | `pnpm-workspace.yaml`, a lockfile, `deno.json`, `tsconfig.json`, `jsconfig.json`, `package.json` | `tsc --lsp --stdio` (TypeScript 7 and later), `typescript-language-server --stdio` |
| `rust` | rust | `Cargo.lock`, `Cargo.toml` | `rust-analyzer` |
| `python` | python | `uv.lock`, `poetry.lock`, `pyproject.toml`, `setup.py`, `requirements.txt` | `pyright-langserver --stdio`, `basedpyright-langserver --stdio`, `pylsp` |

The Go and TypeScript rows are tested against real servers. The Rust and Python rows follow those
servers' documentation and have not been run here.

## Where a command is looked for

A command is a program name or a full path (`~/` is your home folder). A path relative to a folder
is refused: a server starts in the project folder, so such a path would let a repository supply the
program.

A program name is looked for on the `PATH`, in this order:

1. If you have allowed the repository's own tools (next section): the folders its dependencies
   install programs into.
2. The project's environment, when mise gives one.
3. The environment the tool itself started with (for the Paseo plugin: the Paseo daemon's).

Entries of the `PATH` that are not full paths, such as `.`, are passed over.

## A repository's own installed tools

A TypeScript project usually has its own TypeScript in `node_modules`, and since TypeScript 7 that
includes the language server. A Python project may have one in its virtual environment. Using such
a server means running a program that the repository's dependencies chose, and a pull request can
change which one gets installed. So it is not run until you say so, for that repository.

**You are asked where it matters.** When a server for a change is missing from your `PATH` but the
repository has its own, the review says so: the Lookups button turns amber, a pane that wanted the
server offers "Decide in Lookups", and the Lookups sheet asks. Press "Allow this repository's tools"
and the server starts. Nothing is run before you answer, and no dialog interrupts the review.

**One answer covers the repository.** It is filed under the repository's git directory, which every
worktree shares. So it holds for the main checkout and for every worktree of it, wherever a
worktree is and whenever it is made: a new agent worktree needs no new answer.

**It is kept on this machine, by raven**: in `trusted.json` in raven's state folder
(`$XDG_STATE_HOME/raven`, usually `~/.local/state/raven`). Not in a repository, and not in a
host's own settings, which Paseo deletes when a plugin is removed. The command line and every host
read the same file. Take an answer back with "Stop allowing" in the sheet.

```sh
raven trust             # allow the repository you are in
raven trust --revoke    # take it back
raven trust --list      # every repository allowed
```

**Where a repository's own tools are looked for**, nearest first:

1. `node_modules/.bin`, `.venv/bin` and `venv/bin` in the folder of the file being looked up, then
   in each folder above it, up to the root of the worktree.
2. The same folders of the repository's main checkout, when the review is of another worktree. A
   new worktree often has nothing installed yet.

Never above the repository: allowing a repository says nothing about the folders it is inside.

To allow a whole folder of repositories ahead of time, list it in the settings file. Every
repository in or under a listed folder is allowed, with all its worktrees:

```toml
[lsp]
trust = ["~/code/my-team"]
```

Or skip the question altogether: install a server where your `PATH` reaches it, for example
`npm install -g typescript` or `mise use -g npm:typescript`.

## `environment`: a project's tool versions

A server often needs the project's own toolchain: gopls runs the `go` command, and the project may
pin a version. With `environment = "auto"`, when [mise](https://mise.jdx.dev) is installed, the
tool asks it for the project's environment (`mise env --json` in the project folder) and starts
the server with that. mise gives it only for configuration you have trusted with `mise trust`. When
mise refuses, the server starts with the tool's own environment and the Lookups sheet says why.

- `"auto"`: use mise when it is installed.
- `"mise"`: the same, and say so when mise is missing.
- `"none"`: never ask; servers get the environment the tool started with.

mise trusts a configuration file by its path. An edit to a file you already trusted takes effect
here just as it does in a shell in that folder.

## `[web]`: the review in a browser

`raven review` and `raven serve` open the review in a browser page that listens only on the machine
they run on (`docs/review-command.md`). When your browser is on another machine, set

```toml
[web]
tailscale = true
```

and the pages are published over your tailnet with `tailscale serve` for as long as the background
process runs. `--tailscale` and `--no-tailscale` say the same for one run.

`port` is where the background process serves the pages, so that their address is the same from
day to day; when another program has the port, any free one is used and the command says so. `idle`
is how long the process stays when no review is open in a browser and no command is waiting.

## `[review]`: the view a review opens in

A file's code shows in one of three views, chosen above it in the page:

- **Focus**: the changes, where any run of changed lines an agent folded away (`focus_review`,
  `docs/mcp.md`) is one row saying why, which opens where it stands. Folded lines are not counted as
  read, nor as to be read. With nothing folded, it shows what Diff shows.
- **Diff**: every changed line, with the lines around it.
- **File**: every line, with the changed lines marked.

`view` is the one a review opens in. An agent can ask for another (`configure_review`), and its
choice then shows on every page open on the review; your choice in the page comes last, and stands
until the agent asks again.

## Memory

A language server holds a whole project in memory: gopls on a module of ten thousand Go files holds
about 11 GiB when it first loads. `memory` is a budget for all servers together. The default is half
the machine's memory, and never more than 16 GiB.

- All together over the budget: the server asked longest ago is stopped. It starts again when a name
  in its project is next looked up.
- One server over the budget on its own: it is stopped and left alone for 30 minutes. Lookups there
  are text searches and say why. Raise `memory` to use it.
- A server nobody has asked anything for `idle` is stopped.

Extra settings for one server go in its row. gopls is a Go program, and a Go program with a lower
`GOGC` collects garbage more often: slower, with less memory held. How much it saves for gopls has
not been measured here.

```toml
[lsp.servers.go]
env = { GOGC = "50" }
```

## Checking

```sh
raven config                     # the file, mistakes in it, the rows in effect
raven servers --start            # the servers a change needs; starts them and waits
raven nav <path>:<line> <name>   # one lookup: the text search, then the server
raven trust --list               # the repositories whose own tools you have allowed
```
