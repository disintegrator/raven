# Building and releasing

Build from the root of this repository. See [the setup](../blood/README.md) for Blood 0.0.28,
its UI source, Clang and `wasm-ld`. The build and test programs live in `tools/`, not in
the workspace shipped to users. No JavaScript toolchain is required.

| Command | What it runs |
|---|---|
| `./blood/check.sh --ui` | Headless Blood UI, without compiling Wasm or launching a browser |
| `./blood/check.sh` | Type checks, lint, tests, packaging, smoke, Git replay and cross-process workflows, without Chrome |
| `./blood/check.sh --browser` | Also run Chrome on the actual page. Set `RAVEN_TEST_CHROME` if Chrome isn't `/usr/bin/google-chrome` |
| `./scripts/build.sh` | A self-contained release for this machine in `dist/` |
| `./scripts/raven.sh <command>` | The checkout's command. Builds a separate dev binary under `blood/out/` on first use and after edits |

## Binaries

| Asset | Built and run on |
|---|---|
| `raven-linux-x64` | Ubuntu 24.04, x86-64 |
| `raven-linux-arm64` | Ubuntu 24.04, arm64 |
| `raven-darwin-arm64` | `macos-latest`, Apple silicon |

`scripts/build.sh` accepts `--version v1.2.3` (default `dev`), `--target linux-arm64` (must be the
build machine) and `--out DIR` (absolute or relative to this repository; only the release files are
replaced). The Linux release uses `BLOOD_CPU=generic` and glibc. Mac builds target macOS 15 or newer. No
Windows or Intel Mac binaries. A binary needs Git, but neither source checkout, a JavaScript runtime
nor a server installed beside it. A browser displays the review.

1. `tools/pagebuild/` stages a copy of the Blood UI sources and the shared contract, builds the
   Wasm app and puts it in one page with its scripts, styles and notices.
2. `tools/ship/` stages a copy of the native workspace with that page, the version and
   `skills/raven/SKILL.md` as Blood string literals. It builds `raven.main`. No tracked files change.
3. The build runs the binary, checks its reported version and writes `SHA256SUMS`, Raven's `LICENSE`
   and `THIRD-PARTY-NOTICES.md` (Blood and its dependencies). To test a binary away from the build:
   `RAVEN_BIN="$PWD/dist/raven-linux-arm64" ./scripts/tool.sh probe smoke` on Linux arm64, for example. The smoke test copies
   the executable to an empty home, with only Git on PATH, and checks a snapshot and an offline file.

## CI

`.github/workflows/ci.yml` runs for pull requests and pushes to `main`. After the zizmor audit,
two jobs run: the Blood checks with Chrome and Git history, and the native build matrix. `CI passed` is the single check for branch protection. `scripts/porcelain.sh` refuses
a changed checkout or files left untracked. Generated artifacts belong under the ignored build folders.

`.github/workflows/build.yml` is shared with the release. The shared
[setup action](../.github/actions/setup-blood/action.yml) uses `jdx/mise-action` to install Blood
from `mise.toml`. It checks out the UI at the revision in `blood/package.lock` and uses the runner’s Clang.
The build matrix shares one Wasm page built on Linux. The page job uses an existing `wasm-ld`
or installs `lld-18` if missing. Each runner checks the temporary page artifact against the page
job’s digest, embeds it with `scripts/build.sh --page FILE` and runs the native CLI tests. macOS
needs only Xcode’s native compiler. Only release runs upload the native binaries
and run **Collect binaries**. That job checks the notices match,
combines and verifies `SHA256SUMS`, and collects the three binaries. When upgrading Blood, update
the mise and workspace pins, package lock, browser build and license check together.

## Releasing

Run the **Release** workflow from the Actions tab on `main`, choosing patch, minor or major. It:

1. audits the workflows with zizmor;
2. works out the next version from the newest `vX.Y.Z` tag (the first release is `v0.0.1`,
   `v0.1.0` or `v1.0.0`) — `scripts/next-version.sh`;
3. builds and tests the three binaries as in CI, checks their versions and signs the [packslip](https://github.com/jdx/packslip)
   and the build provenance before the release job gets write access;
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

### npm

Nothing is published to npm. Releases up to decision 0025 also staged the Paseo plugin,
`@disintegrator/raven-paseo`, from an `npm` job with trusted publishing; the package is deprecated
on npm, and its trusted publisher and the repository's `npm` environment can go.
