# Building and releasing

The repository is run with [Bun](https://bun.com). `mise.toml` pins Bun and the tools CI uses
(zizmor, oxlint, communique); `mise install` in the checkout gets them.

| Command | Does |
|---|---|
| `bun install` | Installs the packages (the lockfile is `bun.lock`) |
| `bun run lint` | oxlint, with warnings as errors |
| `bun run typecheck` | TypeScript, for the engine, the pages and the Paseo plugin |
| `bun run test` | Every test, browser ones included (Chrome at `/usr/bin/google-chrome`, or `RAVEN_TEST_CHROME`) |
| `bun run build` | The release binaries, in `dist/` |
| `bun run raven <command>` | The command line, from source |

## Binaries

`scripts/build.ts` compiles `packages/cli/src/bin.ts` with Bun into one program per platform:

| Asset | Platform |
|---|---|
| `raven-linux-x64` | Linux, x86-64 |
| `raven-linux-arm64` | Linux, arm64 |
| `raven-darwin-arm64` | macOS, Apple silicon |
| `raven-windows-x64.exe` | Windows, x86-64 |
| `raven-windows-arm64.exe` | Windows, arm64 |

`SHA256SUMS` beside them holds their checksums. Each binary carries the browser scripts already
built (the review page and the viewer inside a shared file), so it needs no Bun, no Node and no
source files. `raven --version` prints its release; run from source it prints `dev`.

`bun run build --target linux-arm64` builds one platform; `--version` sets the release it reports.

Windows binaries are built but not run: the background process that `raven review` talks to listens
on a Unix socket (0008), so on Windows only the commands without it work.

## CI

`.github/workflows/ci.yml` runs on every pull request and on each push to `main`. zizmor audits the
workflows first; the other jobs wait for it:

- **Lint**: oxlint and the type check.
- **Test**: the whole suite.
- **Build**: every binary, and the Linux one is run once.
- **CI passed**: one check for branch protection, green only when all the others are.

Each of lint, test and build ends by failing when the working tree is not clean
(`scripts/porcelain.sh`): an install that rewrote the lockfile, a test that wrote into the
repository, a build output that is not ignored.

Every action is pinned to the commit of its latest release, with the release as a comment.

## Releasing

Run the **Release** workflow from the Actions tab on `main`, choosing patch, minor or major. It:

1. audits the workflows with zizmor;
2. works out the next version from the newest `vX.Y.Z` tag (the first release is `v0.0.1`,
   `v0.1.0` or `v1.0.0`) — `scripts/next-version.sh`;
3. builds the five binaries and checks that the Linux one reports that version;
4. tags the commit, has [communique](https://github.com/jdx/communique) write the release notes from
   the commits and pull requests since the last tag (`communique.toml` sets its model and context),
   and publishes the GitHub release with the notes and the binaries.

If writing the notes or publishing fails, the tag is deleted again, so running it once more gives
the same version.

The release job runs in the `release` environment and needs the `ANTHROPIC_API_KEY` secret there
(or in the repository) for communique. Restrict the environment to `main` in the repository's
settings to keep the key from other branches.
