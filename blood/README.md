# Building Raven in Blood

Raven is one native program. It serves one review page made with Blood's UI toolkit and compiled to
Wasm. The same page also opens in another program's frame or from a single file, without a server.
See [the user guide](../README.md) and [decision 0028](../docs/decisions/0028-raven-in-blood.md).

## Set up a checkout

Use Git 2.44 or newer, Bun, Blood **0.0.28** and Clang with the Wasm target and `wasm-ld` (in LLVM's
lld). For example, Clang and lld 21 on Linux. On Apple silicon use macOS 15+, the Xcode command-line
tools and a build of LLVM that targets Wasm. For the browser tests install Chrome, or set
`RAVEN_TEST_CHROME` to a Chromium executable. The repository's `mise.toml` supplies Bun and the
tools for the scripts, not Blood or LLVM.

From the repository root, with [mise](https://mise.jdx.dev):

```sh
mise install
bun install --frozen-lockfile
git clone --depth 1 --branch v0.0.28 https://github.com/anomalyco/blood ../blood-src
export BLOOD_SRC="$(cd ../blood-src && pwd)"
mise exec github:anomalyco/blood@0.0.28 -- bash
blood --version
(cd blood && blood pkg fetch)
bun run raven --version
bun run raven serve --no-open --no-tailscale --no-pr --base main
```

Stop the server with Ctrl-C. You can also use a [Blood release](https://github.com/anomalyco/blood/releases/tag/v0.0.28)
on PATH instead of the `mise exec` shell. Keep `blood` beside its `std-store`. If your executables
have different names or locations set `BLOOD_CC` and `BLOOD_WASM_LD` to absolute paths. After
fetching the locked packages and the matching sources, builds work with `BLOOD_OFFLINE=1`.

`BLOOD_SRC` is a **second checkout**, not the `blood/` directory here. The release doesn't ship the
UI sources. The web build adapts copies of a few files in `web/dist/stage/`; it does not edit the
upstream tree. Compiler, lockfile and UI sources must match. The language is pre-alpha.

`bun run raven` builds a separate executable in `blood/out/dev/` after edits. `bun run build` makes
a release in `dist/` with the licenses and checksum. Neither program needs Bun or the checkout once
built. See [building and releasing](../docs/releasing.md).

## Work on it

```sh
cd blood
blood test                               # during an edit
blood check && blood lint                 # the whole native workspace
./check.sh                               # native tests, builds, Git replay and host
./check.sh --web                         # also Wasm, embedded binary and browser workflows
./check.sh --web --update                # rewrite the contract example after a deliberate change
```

`bun run test` at the repository root runs `./blood/check.sh --web`. Run just one integration
suite against a build, for example `bun test ./blood/host/e2e.ts` from the root. `RAVEN_BIN` can
point the native suites at another build. Use absolute paths for it and for `BLOOD_SRC`.

For a shorter loop, from `blood/`:

```sh
mkdir -p out
blood build raven.main -o out/raven       # no embedded assets
out/raven snapshot --repo .. --base main --head HEAD --overview
bun web/build.ts --check                  # writes web/dist/page.html
bun web/serve.ts --repo .. --base main    # development bridge; Ctrl-C ends it
bun cli/build.ts -o out/raven             # replace with the complete program
```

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
| `web/` | `raven.web`: [the page](web/README.md), browser adapters, Wasm build and Chrome tests. Has a build workspace of its own |
| `cli/`, `nav/`, `agent/`, `share/`, `test/` | Packaging and integration tests, including one review through multiple processes and protocols |

The agent skill bundled with Raven is `../skills/raven/SKILL.md`. The skill for **working on Blood**
is `../.agents/skills/blood/SKILL.md`. They are different things.
