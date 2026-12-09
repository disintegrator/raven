# 0025 No Paseo plugin

Status: built, 2026-12-09. Ends the Paseo plugin that earlier decisions describe. Asked for by
the user.

## Question

raven was a Paseo plugin first (`packages/paseo-plugin`, `@disintegrator/raven-paseo` on npm): a
Review panel in a workspace, and comments sent straight to a Paseo agent. The user reviews in the
browser page, and said the plugin was "not doing much" for them. Decisions 0014 to 0019 each list
Paseo's panel under "Not tried": it was carried through the React rebuild, notes, the Focus view and
diagrams without being opened. It still cost a build of its own (the review app built ahead of time,
since Paseo cannot build it), steps in CI, two release jobs, and a staged npm version to approve by
hand at every release.

## Decision

1. **The plugin is removed**: its package, its two build scripts (`build:paseo-plugin`,
   `build:paseo-app`), its CI steps and its release jobs. Its dependencies (Paseo's SDK and React
   Native) go with it.
2. **Nothing is published to npm any more.** `@disintegrator/raven-paseo` is deprecated there with
   `npm deprecate`, which needs no new version.
3. **Reviews are not touched.** Marks, comments, notes and the canvas are kept in raven's state
   folder, so the page shows every review the panel did.
4. **An agent in Paseo reaches raven through `raven mcp`**, as any other agent does. It hears from a
   review only while it waits in `wait_for_review`: nothing pushes comments to an agent that is not
   waiting, as the plugin did.
5. **The app still behaves as a guest in somebody else's page**: StyleX, the sheet kept inside the
   app, keys only while it has focus, the router's memory history. It costs nothing to keep, and a
   shared file or a future host needs the same.
6. **Old decisions stay as written.** What they say about Paseo's panel is history.

## Left to the user

- `npm deprecate @disintegrator/raven-paseo "<message>"`, with 2FA.
- On npmjs.com, removing the package's trusted publisher; on GitHub, the `npm` environment.
- `paseo plugin remove raven` in their own Paseo.

## Checked

- `bun run lint`, `bun run typecheck` and the test suite, with the plugin gone.
