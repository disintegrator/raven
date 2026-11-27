# 0006 Language servers from a table, set up in the tool's own settings

Status: accepted and merged to `main`, 2026-11-26. Built on branch `lsp` and tried in Paseo first;
the trust design was changed on the way (see "Who decides what runs"). Replaces two points of 0003:
the cap of two servers and the 12 GiB default.

## Question

Can precise lookups work for any language that has a server, without the engine knowing Go from
TypeScript? And where do the settings live, so that neither a host (Paseo) nor a repository under
review owns them?

## Decision

1. **A table decides which server runs.** A file's language picks a row. The row's root markers pick
   the project folder: for each marker in order, the nearest folder that has it, from the file up to
   the repository root. One server runs for each row and folder. The engine holds no code for any one
   language server.
2. **Four rows are built in**: Go (`gopls`), TypeScript and JavaScript (`tsc --lsp --stdio`, which
   TypeScript 7 carries, then `typescript-language-server --stdio`), Rust (`rust-analyzer`) and
   Python (`pyright-langserver`, `basedpyright-langserver`, `pylsp`). A row lists commands in order;
   the first that is installed and answers the first message is used.
3. **Settings are the tool's own**, under its name, `raven`: `$XDG_CONFIG_HOME/raven/config.toml`
   wherever `XDG_CONFIG_HOME` is set, else `~/.config/raven`, on macOS too (where command-line
   tools keep settings there, not in `~/Library`). `RAVEN_CONFIG` names another file;
   `RAVEN_LSP=off` turns servers off for one run. The file is read again when it changes. A mistake
   in it is reported and leaves that one setting at its built-in value.
   Reference: `docs/settings.md`.
4. **A lookup is answered twice.** `nav.lookup` answers at once from a text search, as before.
   `nav.precise` asks the server and says `ready`, `pending` or `unavailable`. A call waits at most
   25 seconds, because hosts cap calls (Paseo at 30); the client asks again while it is pending. The
   pane draws the first answer, then the second in its place. A server that is already up answers
   within a moment, and then only its answer is drawn.
5. **The server is asked about the text under review.** The file a name was clicked in is given to
   the server as the review has it, whatever is on disk. When a review is reloaded onto other files,
   the server is told which files changed: the servers here keep no watch of their own. A server is
   asked only when the files on disk are the files under review: a review of the working tree, or of
   the commit that is checked out.
6. **What the engine adds to a server's answer**: each place is marked as a changed line, a changed
   file or outside the change; a generated sqlc method, reached directly or as what implements an
   interface, is answered with its `-- name:` query first; a definition outside the repository is
   named by what it is part of (from its path) and its source is shown, read from this machine.
7. **Memory has a budget, not a count of servers.** All servers together may hold
   `min(16 GiB, half the machine's memory)`. Past that the least recently used one is stopped. One
   that is over the budget on its own is stopped and left alone for 30 minutes, with the reason
   shown. A server nobody has asked anything for 15 minutes is stopped. One that dies is started
   again on the next lookup; three deaths in 10 minutes and it is left alone for 10.
8. **Servers start when a review opens**: those for the three rows that serve the most changed
   files. Each is given one changed file, which is what makes a server read the project.

## Who decides what runs

A review tool is where a person looks at code they have not read yet. So:

- **The command comes from the person's settings, never from the repository.** No file in a
  repository can add or change a row. A command is a program name or a full path; a path relative
  to a folder is refused, since a server starts in the project folder.
- **A program name is looked for on the PATH.** PATH entries that are not full paths (`.`, an empty
  entry) are passed over, for the same reason.
- **A repository's own installed tools are not run** (a server in `node_modules/.bin` or a virtual
  environment) until the person allows them for that repository. A pull request can change what
  gets installed there. The review asks where it matters: when a server for the change is missing
  from the PATH and the repository has its own, the Lookups sheet offers one button. No dialog
  interrupts, and nothing runs before the answer.
- **The answer is for the repository, and raven keeps it.** It is filed under the repository's git
  directory, which all its worktrees share, so it holds in every worktree wherever one is made: a
  list of folders in a settings file would not scale to worktrees that agents create by the dozen
  (the first design, replaced the same day). It lives in `trusted.json` in raven's state folder:
  not in the repository, and not in a host's plugin settings, which Paseo deletes when a plugin is
  removed and which no other host would read. `lsp.trust` in the settings still allows whole
  folders ahead of time.
- **Own tools are looked for inside the repository only**: from the file's folder up to the
  worktree's root, then the same folders of the main checkout, since a new worktree often has
  nothing installed. Never above the repository.
- **A project's environment is read through mise**, when mise is installed: `mise env --json` in
  the project folder gives the tool versions and variables the project pins. mise gives them only
  for configuration the person has trusted with `mise trust`, and refuses otherwise; then the
  environment the engine started with is used, and the status view says so. The limit of this:
  mise trusts a file by its path, so an edit to an already trusted `mise.toml` takes effect here as
  it does in a shell in that folder. `environment = "none"` turns this off.
- **A server is a program the person installed.** It reads the project and may run the language's
  own tools on it (gopls runs `go list`). That is the cost of asking a compiler-grade tool, and the
  reason servers are something the person sets up.

## Measured

gopls 0.24.0 on gram at 9b16c1d3b9 (one module, 9.6k Go files), 10 cores, 58 GiB:

| | Time | Memory held |
|---|---|---|
| First precise answer from a cold start: 14 implementers of `NetworkIngressProvisioner` | 26 s | 11 GiB |
| The same with gopls's disk cache warm | 9 s | 4.6 GiB |
| A further lookup once loaded | 1 s | |
| The next lookup after `kill -9` on gopls | 11 s | |

`historyIngressProvider` is listed as an implementer outside the change, and
`GetActiveIngressesByDNSName` lands on `server/internal/netingress/queries.sql:28` through the
interface in front of the generated method. These are the two navigation checks of the plan (M2);
they run as an opt-in test (`RAVEN_TEST_GRAM_LSP=1`).

On a small Go module gopls answers in 0.3 s. TypeScript 7's server answers in 0.2 s once started,
about 2 s from nothing, on this repository.

The 12 GiB default of 0003 left gopls on gram one gigabyte from being stopped, hence 16.

## Not built

- Removed lines are looked up by text search only: a server reads the code as it is now.
- In a review of committed work only, a file with uncommitted edits other than the one clicked in
  is read by the server from disk, so a line number in it can be off.
- Names inside the source of an outside definition are not links.
- The `linguist-language` attribute is not read; a language is known by file ending, and
  `[languages]` in the settings adds endings.
- Build tags and other platforms' files are whatever the server makes of them by default.
- Servers are not installed for the person.
- Windows is not supported (0010). What was written for it here, a settings folder under
  `%APPDATA%` and finding programs by their Windows endings, was never run and is removed.
