# 0010 Bun, release binaries and CI

Status: accepted, 2026-11-27.

## What changed

- **Bun runs the repository.** It installs the packages (`bun.lock`, hoisted so the Paseo plugin
  finds its packages where npm put them), runs the tests (`bun test`, which runs the existing
  `node:test` files as they are) and bundled the browser scripts (`Bun.build`, in place of esbuild)
  until Vite took that over (below).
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

## The browser scripts are built by Vite (2026-11-28)

The review app is React now (decision 0015), and what it is built from (the router's, StyleX's and
Redact's plugins) are Vite plugins. So Vite builds the browser scripts (`packages/ui/build.ts`): the
page's and the shared file's, and the panel's for the Paseo plugin. Bun still runs everything
else, bundles the command line and the plugin, and compiles the binaries.

- **A release has no Vite in it.** `scripts/build.ts` builds the two scripts with Vite and puts them
  in place of `web/embedded.ts`, as before. What builds them is imported only when a script is
  built from source, under a name no bundler follows.
- **From source, a script is built once and kept.** A build takes about a second, and each process
  run from a checkout would pay it. The script is kept in `node_modules/.cache/raven` with the
  digest of every file it was built from, and of the build, the lockfile and the routes, and used
  while they all read the same (`packages/cli/src/bundle.ts`, tested in `bundle.test.ts`).

## Not done

- **Signing.** macOS will quarantine a downloaded binary (`xattr -d com.apple.quarantine raven`).
- **A CHANGELOG.md in the repository.** The notes are the release's body; keeping a file too would
  mean the workflow pushing a commit to `main`.

## Windows is not supported (2026-11-27)

The first cut of this built two Windows binaries. They had never been run, and `raven review` could
not have worked in them: its background process listens on a Unix socket (0008). Making it work
came to the three steps at the end of this section. The reviewer chose to drop Windows instead.

- **No Windows binary is built.** The targets are Linux (x64, arm64) and macOS (Apple silicon).
- **What was written for Windows is removed**: the settings folder under `%APPDATA%`, finding
  programs by their Windows endings, opening a browser through `cmd`, and the branches around
  process groups. None of it had been run.
- **raven says so at the door.** On Windows the command line, and the engine under any host, answer
  with one sentence, "raven does not run on Windows. It is built for Linux and macOS.", instead of
  failing somewhere inside.

Should it be wanted later, this is what it takes:

1. A way in for commands that needs no Unix socket. A loopback TCP port with the same line-based
   protocol is the smaller risk: Bun's named pipes on Windows were still getting fixes in 1.4.x, a
   pipe can be read by everyone on the machine by default, and a TCP path can be run by the tests
   on Linux. A port has no folder to lock, so the port and two secrets go in a file in the person's
   state folder: a command presents one, the process answers with the other, and a start lock keeps
   two commands from starting two processes.
2. The pieces removed above, written again and this time run.
3. A Windows job in CI that runs the type check and the tests. Expect it to find more than the
   socket: paths and process handling were written for Unix throughout.
