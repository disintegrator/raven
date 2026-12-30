# Building Raven in Blood

Raven is one native program. It serves one review page made with Blood's UI toolkit and compiled to
Wasm. The same page also opens in another program's frame or from a single file, without a server.
See [the user guide](../README.md) and [decision 0028](../docs/decisions/0028-raven-in-blood.md).

## Set up a checkout

Use Git 2.44 or newer, Blood **0.0.28** and Clang with the Wasm target and `wasm-ld` (in LLVM's
lld). For example, Clang and lld 21 on Linux. On Apple silicon use macOS 15+, the Xcode command-line
tools and a build of LLVM that targets Wasm. Only the extra browser tests require
Chrome. Set `RAVEN_TEST_CHROME` if the executable isn't `/usr/bin/google-chrome`.

Install the [Blood release](https://github.com/anomalyco/blood/releases/tag/v0.0.28) on PATH beside
its `std-store`, or use `mise exec github:anomalyco/blood@0.0.28 -- bash` for a shell with that
version. The root `mise.toml` only lists workflow audit and release-note tools. From the repository root:

```sh
git clone --depth 1 --branch v0.0.28 https://github.com/anomalyco/blood ../blood-src
export BLOOD_SRC="$(cd ../blood-src && pwd)"
blood --version
(cd blood && blood pkg fetch)
./scripts/raven.sh --version
./scripts/raven.sh serve --no-open --no-tailscale --no-pr --base main
```

Stop the server with Ctrl-C. If your executables
have different names or locations set `BLOOD_CC` and `BLOOD_WASM_LD` to absolute paths. After
fetching the locked packages and the matching sources, builds work with `BLOOD_OFFLINE=1`.

`BLOOD_SRC` is a **second checkout**, not the `blood/` directory here. The release doesn't ship the
UI sources. The web build adapts copies of a few files in `web/dist/stage/`; it does not edit the
upstream tree. Compiler, lockfile and UI sources must match. The language is pre-alpha.

`./scripts/raven.sh` builds a separate executable in `blood/out/dev/` after edits and runs it
from your working directory. `./scripts/build.sh` makes a release in `dist/` with the licenses and
checksum. See [building and releasing](../docs/releasing.md).

## Work on it

From the root:

```sh
(cd blood && blood test)             # during an edit
./blood/check.sh --native            # tools, host, engine, Git replay and LSP; no BLOOD_SRC needed
./blood/check.sh --ui                # UI model, headless layout and input; no Wasm build or Chrome
./blood/check.sh                     # build the whole program and run all browser-free suites
./blood/check.sh --browser           # also exercise the packaged page in real Chrome
./blood/check.sh --update            # rewrite the contract example after an intentional change
```

The default gate checks, tests and lints the two native workspaces and the staged UI, builds the
Wasm page into `blood/out/raven`, then exercises that binary in temporary repositories and homes.
The headless tests draw the actual controls with Blood's UI toolkit. Chrome tests cover browser
behavior such as selection, sandbox policy and downloads. [Why the split](../docs/decisions/0029-builds-and-testing.md).

For a shorter loop, build just what you need:

```sh
(cd blood && mkdir -p out && blood build raven.main -o out/raven)   # no embedded assets
blood/out/raven snapshot --repo . --base main --head HEAD --overview
./scripts/tool.sh pagebuild --check       # writes blood/web/dist/page.html
./scripts/tool.sh ship embed              # replaces blood/out/raven with the complete program
./scripts/tool.sh hostcase                # one integration suite against blood/out/raven
./scripts/tool.sh webtest guide           # one group of Chrome cases
```

`RAVEN_BIN` can point an individual integration suite at another build. Use absolute paths for it
and for `BLOOD_SRC`. The comprehensive gates always build their own binary.

A plain `blood build` is enough to exercise Git or the direct host protocol. Set `RAVEN_PAGE` and
`RAVEN_SKILL` to files to use those assets without embedding them. Keep one build at a time per
checkout: builds share `out/` and `web/dist/`. Both are ignored; remove them to start over. Don't
edit the native and Wasm copies of the contract separately.

## Where things live

| Folder | What it does |
| --- | --- |
| `contract/` | `raven.contract`: pure types for native and browser code, no I/O. [Wire format](docs/contract.md) |
| `engine/` | `raven.engine`: Git, units, code, rules and history; `Source.Git` and `Code.Live` supply the real services. [Engine](docs/engine.md), [language servers](docs/nav.md) |
| `host/` | `raven.host`: [review state and requests](docs/host.md), delivery, agent and embedding adapters |
| `app/` | `raven.main`: [commands and page server](docs/cli.md), [MCP and agent workflows](docs/agents.md), [sharing and import](docs/sharing.md). `raven.example.main` writes the contract example |
| `web/` | `raven.web`: [the page](web/README.md), browser adapters and staged Wasm build. Has a build workspace of its own |
| `agent/` | Patches for the optional Regolith interoperability check |
| `../tools/` | Standard-library-only Blood workspace: page assembly, packaging, test drivers and integration suites |

The agent skill bundled with Raven is `../skills/raven/SKILL.md`. The skill for **working on Blood**
is `../.agents/skills/blood/SKILL.md`. They are different things.
