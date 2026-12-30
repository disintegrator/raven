# Raven in Blood

This is a working first version of the rewrite. A native Blood program reads changes from Git and keeps
your review. Blood compiled to Wasm drives the review page, with selectable text in the browser. The
existing Raven in `packages/` is unchanged. The two versions keep their reviews separately.

## Start

Needs [mise](https://mise.jdx.dev), Git 2.44+, Clang 16+ with its Wasm target, `wasm-ld` (part of LLVM's
lld), and Chrome. From the repository's root:

```sh
mise install                                          # the repository's own tools, Bun and Node among them
bun install
git clone --depth 1 --branch v0.0.28 https://github.com/anomalyco/blood ../blood-src
mise exec github:anomalyco/blood@0.0.28 -- bash       # a shell with this Blood on its PATH
export BLOOD_SRC="$(cd ../blood-src && pwd)"          # its UI's source, which the release leaves out

mkdir -p blood/out
(cd blood && blood build raven.main -o out/raven)     # the program
bun blood/web/build.ts                                # the page
bun blood/web/serve.ts --repo .                       # prints a link; Ctrl-C ends it and all it started
```

- The repository's `mise.toml` doesn't have Blood, so `mise install` alone doesn't bring it.
- Keep Blood at 0.0.28: the compiler, its packages and `BLOOD_SRC` have to match.
- If Clang or `wasm-ld` has another name or isn't on your PATH, set `BLOOD_CC` and `BLOOD_WASM_LD`.
- If `blood guide` reports a writable installation, check the permissions on your private Blood installation
  (`mise where github:anomalyco/blood@0.0.28`). The build doesn't need `blood guide`.

What is built goes to `blood/out/` (the program), `blood/web/dist/` (the page, and the workspace it is built
in) and Blood's own cache. Git ignores the two folders; delete them to start afresh.

## Review something

```sh
bun blood/web/serve.ts --repo DIR                            # HEAD to the working files
bun blood/web/serve.ts --repo DIR --base main                # main to the working files
bun blood/web/serve.ts --repo DIR --base HEAD~3 --head HEAD  # two commits, exactly
bun blood/web/serve.ts --repo DIR --state /some/folder       # keep this review apart
```

Press `?` in the page for its keys. `--base main` compares with `main` itself, not with where your branch
left it. The link works on this machine only.

Marks, comments and questions are kept as you make them, in `~/.local/state/raven-blood` (or under
`XDG_STATE_HOME`), one review for each checkout, base and head. With `--state` they go to that folder
instead: use it to try things.

**Sending is by hand.** The page prepares the text; you copy or save it, give it to the agent, and say that
you did. Nothing connects this to Pi Roam yet: its Raven pane still runs the program in `packages/`.

**An agent** has a process of its own, which may look, show you a place and answer a question that was
sent. Give it the same `--repo`, `--base`, `--head` and `--state` as the page. One request a line:

```sh
echo '{"id":1,"command":{"type":"open"}}' | blood/out/raven host --agent --repo DIR
```

[Answering a question](web/README.md#answer-as-an-agent) shows the rest.

Without the page, `blood/out/raven snapshot --repo DIR` prints the change as JSON. It takes `--base` and
`--head` too, and `--overview` leaves out the text.

## Work on it

```sh
cd blood
blood test             # while working
./check.sh             # types, tests, lint, builds, the example, the last 40 commits against Git, the host
./check.sh --web       # all that, then the page: its tests and lint, and Chrome on the host just built
./check.sh --update    # after changing the contract on purpose: rewrites the example. Goes with --web
```

`check.sh` builds `out/raven` in place. Only `--web` needs `BLOOD_SRC`, `wasm-ld` and Chrome;
`RAVEN_TEST_CHROME` names another than `/usr/bin/google-chrome`.

| Folder | Package | Holds |
| --- | --- | --- |
| `contract/` | `raven.contract` | The types on the wire. No I/O, so it builds for Wasm too |
| `engine/` | `raven.engine` | Git to snapshot, declarations, lookups. `Source` is the seam: `Source.Git` for real, a made-up change in tests |
| `host/` | `raven.host` | One review over standard input and output, and its store |
| `app/` | `raven` | The `raven` command, and `raven.example.main`, which writes `docs/contract.example.json` |
| `web/` | `raven.web` | The page, its build and the local launcher. Built in a workspace of its own, so it isn't in `workspace.blood` |

- [`docs/contract.md`](docs/contract.md): what the parts say to each other, the limits, and what reading a
  checkout is safe from.
- [`docs/host.md`](docs/host.md): how `raven host` behaves, the agent's side, sending, the store.
- [`web/README.md`](web/README.md): the page, and how another program would hold it in a frame.

`workspace.blood` and `package.lock` are shared: one person changes them at a time.

## Not here yet

- Delivering to an agent, MCP, and a pane in Pi Roam.
- Declarations in anything but Go, TypeScript and JavaScript: other files are one unit each.
- Language servers. Lookups go by name, in changed files only.
- Colours for code, rendered Markdown and diagrams, notes and lines of inquiry, history, the canvas.
- What a unit read when you viewed it: the page says that it changed, not how.
- Finding a branch's base or pull request.
- Release packaging. So far this has only been tested on Linux with Chrome.
