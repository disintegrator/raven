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

`SHA256SUMS` beside them holds their checksums. `LICENSE` is raven's license, and
`THIRD-PARTY-NOTICES.md` holds the license of every package built into the binaries, with its NOTICE
file when it has one. The build lists those packages from what Bun reports having bundled, so a new
dependency is covered once it is used, and it stops with an error if one ships no license file.

Each binary carries the browser scripts already built (the review page and the viewer inside a
shared file) and the skill that `raven mcp` hands to agents (`skills/raven/SKILL.md`), so it needs
no Bun, no Node and no source files. `raven --version` prints its release; run from source it
prints `dev`.

`bun run build --target linux-arm64` builds one platform; `--version` sets the release it reports.

Windows is not supported, and no binary is built for it (decision 0010). Run there, raven says so
and stops.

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
3. builds the three binaries and checks that the Linux one reports that version;
4. tags the commit, has [communique](https://github.com/jdx/communique) write the release notes from
   the commits and pull requests since the last tag (`communique.toml` sets its model and context),
   and publishes the GitHub release with the notes and the binaries.

If writing the notes or publishing fails, the tag is deleted again, so running it once more gives
the same version.

The release job runs in the `release` environment. communique has no Anthropic API key: it trades
the job's GitHub OIDC token for a short-lived access token through Anthropic's [workload identity
federation](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation), which
is why the job asks for `id-token: write`. It needs three secrets in the environment (or in the
repository): `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID` and
`ANTHROPIC_SERVICE_ACCOUNT_ID`. Scope the federation rule to this repository's `release`
environment and to this workflow on `main`: the subject is
`repo:disintegrator@678548/raven@1473533361:environment:release` (the repository uses GitHub's
immutable subject format, owner and repository IDs included; `gh api
repos/disintegrator/raven/actions/oidc/customization/sub` shows the prefix), with
`job_workflow_ref` set to `disintegrator/raven/.github/workflows/release.yml@refs/heads/main`.
Also restrict the environment to `main` in the repository's settings, so no other branch or
workflow can get a token.
