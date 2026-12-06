# Building and releasing

The repository is run with [Bun](https://bun.com). `mise.toml` pins Bun and the tools CI uses
(Node, zizmor, oxlint, communique); `mise install` in the checkout gets them.

| Command | Does |
|---|---|
| `bun install` | Installs the packages (the lockfile is `bun.lock`) |
| `bun run lint` | oxlint, with warnings as errors |
| `bun run typecheck` | TypeScript, for the engine, the pages and the Paseo plugin |
| `bun run test` | Every test, browser ones included (Chrome at `/usr/bin/google-chrome`, or `RAVEN_TEST_CHROME`; without it they are skipped) |
| `bun run test:timings` | The same, and writes how long each file took to `test-timings.json`. The tests run their files side by side, the slowest first by that file: run it again when files are added or grow slow |
| `bun run build` | The release binaries, in `dist/` |
| `bun run build:paseo-plugin` | The Paseo plugin's npm package, in `dist/paseo-plugin/` |
| `bun run build:paseo-app` | The review app for the Paseo panel, in `packages/paseo-plugin/client/review-app.js` (see below) |
| `bun run dev <link>` in `packages/ui` | The review app on a Vite dev server, against a review raven is serving (see below) |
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

`bun run build --target linux-arm64` builds one platform; `--version` sets the release it reports;
`--out` names the folder, relative to the repository or absolute (it is emptied first, so it cannot
be the repository or a folder above it).

### The browser scripts

The review app (decision 0015) is built with Vite and its plugins (`packages/ui/build.ts`): the
page's script (`web/main.ts`) and the one inside a shared file (`web/viewer.ts`). The build puts
them in the binary, which has no Vite in it and builds nothing.

Run from source, the command builds a script the first time a process needs it, and keeps it in
`node_modules/.cache/raven` of the checkout (`packages/cli/src/bundle.ts`). The next process uses
what is kept while every file it was built from reads as it did, and so do the build itself, the
lockfile and the list of routes: an edit to the app builds it again. A build takes about 0.9 s on
the dev box; `raven share` from source takes 1.4 s without what is kept and 0.5 s with it. The
release build never uses what is kept.

The notices list the packages from the module ids of Vite's build, so Redact, the TanStack
libraries, ui-sdk and StyleX are listed, and React, Vite and the plugins that build the app are not.
A package that ships no license file stops the build until its text is kept by hand in
`scripts/licenses/` and named in `scripts/notices.ts`: StyleX's runtime (`@stylexjs/stylex`, the
text of its repository's LICENSE) and `@tanstack/markdown` (which names MIT and has no license text
anywhere: its file says so) are kept that way.

The page's script is 874 KB minified (292 KB gzip), and every shared review carries its viewer
whole (879 KB; `share.test.ts` fails when it grows past 923 KB). The build leaves out of Redact what
nothing uses (hydration, Activity, Fragment refs, `lazy`: `REDACT_FEATURES` in `packages/ui/build.ts`
says how that was checked) and minifies the stylesheet StyleX writes.

Windows is not supported, and no binary is built for it (decision 0010). Run there, raven says so
and stops.

## The Paseo plugin package

`scripts/build-paseo-plugin.ts` builds the plugin as one npm package, `@disintegrator/raven-paseo`.
Paseo installs an npm plugin with `npm install --omit=dev --ignore-scripts` and compiles it from its
`index.client.ts` and `index.server.ts`, so the package can have no dependencies on raven's private
workspace packages. Bun bundles each side, with the engine, protocol and UI and every third-party
package they use, into `client/index.js` and `server/index.js`, each with a linked source map that
holds its sources. The review app goes inside the client's bundle (below). What Paseo supplies to
every plugin (its SDK, React, React Native, TanStack Query and zod) stays external, as it does in
Paseo's own build. The two entries only re-export the
bundles. `LICENSE` and `THIRD-PARTY-NOTICES.md` go in too, made the same way as the binaries'.

To check a build the way Paseo will load it, compile it with Paseo's own compiler,
`compileDirectoryPlugin(dir, paseoVersion)` from `@getpaseo/server`'s
`dist/server/server/plugins/compiler-build.js`.

### The panel's review app

Paseo compiles a plugin itself, with esbuild, from source for a directory install and from the
package as published for an npm one. It can run none of what the review app is built from (the
router's, StyleX's and Redact's Vite plugins), so the panel can only have the app built ahead of
time: `packages/paseo-plugin/app/panel.ts` exports a `mountReview` that keeps the app's place in
memory, and `scripts/build-paseo-app.ts` builds it, with Redact and the stylesheet inside it, into
`packages/paseo-plugin/client/review-app.js`: one ES module, written in ES2020 (what Paseo's compiler
turns a client into), that imports nothing. The build stops if it imports anything, since the app
must share no React with Paseo's. `client/web.ts` requires it.

The built file is not committed: it is 880 KB of minified text, and would be out of date with each
change to the app. A directory install needs it built first, and again after each change to the app:

```sh
bun run build:paseo-app
paseo plugin reload raven
```

When it is missing the plugin still compiles (the require is guarded), and the panel says, where
the review would be, what to run. The npm package builds the app itself: `bun run
build:paseo-plugin` builds it into a scratch folder, carries it inside `client/index.js`, and lists
what the app is built from in its notices. CI builds it both ways.

Sizes, as Paseo's compiler leaves the client (minified, then lowered to ES2020 without async
functions):

| Panel client | Minified | Gzip |
| --- | ---: | ---: |
| The plain DOM app, before decision 0015 | 338 KB | 108 KB |
| The review app | 1,023 KB | 330 KB |

## Working on the review app

`bun run dev <link>` in `packages/ui` runs the review app on a Vite dev server, so that a change to a
part shows as soon as it is saved, with its state kept (React Refresh, with Redact behind it), and a
change to a style too (StyleX's development mode). It runs against a review raven is serving: start
one with `bun run raven serve` in a checkout (or `raven review`), and give its link. The page is the
command's own (`web/main.ts`), given what raven's page holds (the review's key, folder and
path); its calls go to the dev server, which passes them on to raven's with raven's address as their
origin. Open the address it prints. `RAVEN_RUNTIME=react` runs it on React itself.

## CI

`.github/workflows/ci.yml` runs on every pull request and on each push to `main`. zizmor audits the
workflows first; the other jobs wait for it:

- **Lint**: oxlint and the type check.
- **Test**: the whole suite. The workflow installs no browser of its own: the browser tests run
  only when the runner's image has Chrome at `/usr/bin/google-chrome`, and are skipped otherwise.
- **Build**: every binary, and the Linux one is run once; the panel's app for a directory install;
  then the plugin package, and that it has its bundles, source maps and licenses.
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
3. builds the three binaries and checks that the Linux one reports that version, and builds the
   Paseo plugin package at that version;
4. tags the commit, has [communique](https://github.com/jdx/communique) write the release notes from
   the commits and pull requests since the last tag (`communique.toml` sets its model and context),
   and publishes the GitHub release with the notes and the binaries;
5. stages the plugin package on npm (`npm stage publish`).

A staged version is not installable yet. Approve it on npmjs.com, in the package's **Staged
Packages** tab, or with `npm stage list` and `npm stage approve <stage-id>`. Either way npm asks for
your 2FA. If staging fails, re-run that job alone: the GitHub release is already out.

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

The npm job runs in the `npm` environment and has no npm token: it uses npm's [trusted
publishing](https://docs.npmjs.com/trusted-publishers). npm trades the job's OIDC token for a
one-time credential, and because the repository is public, adds provenance on its own. Staging
needs npm 11.15.0 or later; the npm that comes with the pinned Node has it.

Set it up once:

1. Make the package exist, since a trusted publisher can only be added to one that does. Logged in
   to npm, stage a blank `0.0.0` by hand: a folder with only a `package.json` (the name, version
   `0.0.0`, `"publishConfig": { "access": "public" }`) and a README saying it is a placeholder.
   Run `npm stage publish` there, then **approve** it (`npm stage approve <stage-id>`). Do not
   reject it: rejecting the only staged version of a new package deletes the package, and its
   trusted publisher with it.
2. On npmjs.com, in the package's **Settings**, under **Trusted publishing**, add GitHub Actions:
   organization or user `disintegrator`, repository `raven`, workflow `release.yml`, environment
   `npm`. Leave **Allowed actions** at `npm stage publish` alone: do not allow `npm publish` or
   `npm dist-tag`, so every version from CI waits for a person to approve it. The first publish
   through it has to happen within two days, or the configuration expires.
3. Under **Publishing access**, choose "Require two-factor authentication and disallow tokens".
4. Create the `npm` environment in the repository's settings and restrict it to `main`.

When staging fails with `ENEEDAUTH`, npm could not trade the job's OIDC token for a credential;
the `oidc` lines of the step's verbose log say why. Usually the package does not exist, or the
trusted publisher does not match the workflow file, environment or repository.

`repository.url` in the package (`git+https://github.com/disintegrator/raven.git`) has to match
this repository exactly, or npm refuses the credential.

