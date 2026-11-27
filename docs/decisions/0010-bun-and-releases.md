# 0010 Bun, release binaries and CI

Status: accepted, 2026-11-27.

## What changed

- **Bun runs the repository.** It installs the packages (`bun.lock`, hoisted so the Paseo plugin
  finds its packages where npm put them), runs the tests (`bun test`, which runs the existing
  `node:test` files as they are) and bundles the browser scripts (`Bun.build`, in place of esbuild).
  `mise.toml` pins it.
- **The engine stays Node-compatible.** The Paseo plugin's server runs inside Paseo's Node process,
  so `@raven/core`, `@raven/protocol` and `@raven/ui` use no Bun API. Only the command line
  (`@raven/cli`) and `scripts/` do.
- **One binary per platform.** `bun build --compile` (through `scripts/build.ts`) makes a program
  with the runtime in it. The browser scripts are built first and put in place of
  `web/embedded.ts`, because a binary has no source files to bundle at run time. A binary's
  background process is the binary itself, and it counts as the same code as another process when
  it reports the same release.
- **A linter.** There was none. oxlint with its default rules found ten things; eight are fixed.
  Two rules are off: `no-useless-spread`, because each flagged copy is iterated while the original
  is changed, and `no-control-regex`, for the pattern that strips terminal colours.
- **Bun's five-second test timeout is raised** to five minutes: the browser and language-server
  tests take longer, and `node --test` had no timeout.

## Not done

- **Windows** binaries are built, not run. The background process listens on a Unix socket.
- **Signing.** macOS will quarantine a downloaded binary (`xattr -d com.apple.quarantine raven`),
  and Windows SmartScreen will warn.
- **A CHANGELOG.md in the repository.** The notes are the release's body; keeping a file too would
  mean the workflow pushing a commit to `main`.
