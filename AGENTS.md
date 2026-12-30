<!-- intent-skills:start -->
## Skill Loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task:
- Run `bunx --no-install --package @tanstack/intent intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `bunx --no-install --package @tanstack/intent intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- Monorepos: when working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Multiple matches: prefer the most specific local skill for the package or concern you are changing; load additional skills only when the task spans multiple packages or concerns.
<!-- intent-skills:end -->

# Notes for agents

raven is guided code review for large changes. `docs/decisions/` holds its decisions, numbered in
the order they were made. Read the ones about what you are changing before you change it.

## Raven in Blood

The product, including the review page, is in `blood/`. Read the installed Blood skill
(`.agents/skills/blood/SKILL.md`), decision 0028 and `blood/README.md` before changing it. Use the
pinned compiler and matching UI sources. The pure types in `blood/contract/` build twice, for
native and Wasm. Never edit generated files in `blood/out/` or `blood/web/dist/`. Update the
contract example deliberately with `./blood/check.sh --update`. Run `bun run lint`, `bun run typecheck`
and `bun run test` from the root for the full gate. Keep the release free of runtime build tools.

`packages/` is the TypeScript reference, not a runtime dependency of the Blood program. Its scripts
have the `reference:` prefix. The React-specific notes below apply only when working on that reference.

## The reference review app

The review app is in `packages/ui/src/app`, a React app (decision 0015 says what it is built from,
and why). Every host mounts it: the page of `raven review` and `raven serve`
(`packages/cli/src/web/main.ts`), the same page in a frame of another program's (`raven host`,
`web/hosted.ts`, decision 0027) and a shared file (`web/viewer.ts`).

Vite builds its scripts (`packages/ui/build.ts`). Run from source, the command builds them on first
use and keeps them in `node_modules/.cache/raven`, used again until a file they were built from
changes. A release binary has them built in, and no Vite.

To work on it, `bun run dev <link>` in `packages/ui` runs the app on a Vite dev server against a
review raven is serving (`bun run raven serve` in a checkout gives a link): a change to a part shows
as soon as it is saved.

What it is built from:

- TanStack Router for routes and for state kept in the address. Not TanStack Start: there is no
  server of ours behind a shared file.
- TanStack Query for data. Not TanStack DB.
- TanStack Form for every form.
- TanStack Markdown wherever Markdown is shown.
- TanStack Hotkeys for keys.
- ui-sdk for how a control behaves, and StyleX for how it looks. Not Tailwind: the app runs inside
  other people's pages, and StyleX's class names and variables cannot meet theirs.
- React is what the code is written against. The browser scripts are built with TanStack Redact
  standing in for it. `REDACT_FEATURES` in `packages/ui/build.ts` leaves out of Redact what nothing
  uses: revisit it before the app uses `hydrateRoot`, `<Activity>`, `React.lazy` or a ref on a
  Fragment, or that part quietly does less.

### Where things go

Everything is under `packages/ui/src/app`.

- `mount.tsx`: what a host calls. `router.tsx`, `context.ts`: the router, and what every route is given.
- `routes/`: one file a route, and little in it: what of the address it reads, and what it waits
  for. `routeTree.gen.ts` beside them is written by the build: never by hand, and it is committed.
- `features/`: a folder for each part of the review. `screen.tsx` lays them out. A feature reads
  what it needs itself, and registers its own keys.
  - `header`: what is reviewed, how far the review has come, and its buttons. `outline`: the lines
    of inquiry, the files and units, what the rules skipped. `rules`, `servers`, `comments`: their
    sheets. `answer`, `share`, `bases`: the bars under the header, and what ends a review.
  - `threads`: follow-ups under notes and under a summary, an agent's replies, the bar that asks
    them, and the watch that says when a reply arrives (decision 0026).
  - `canvas`: the canvas, kept outside React in `store.ts` and read with `useCanvas`. It is made of
    panels (decision 0018): each tree starts from one, a file's diff or a line of inquiry's panel, and
    its side trips hang from it on lanes. The map, the keys that move about it, and walking a line of
    inquiry (`walk.tsx`). `trips`: what a panel other than a file's shows (a name, a place, a unit's
    history, a commit, the panel a line of inquiry opens with), and `useOpenTrip` to open one.
  - `place`: a file's diff on the canvas, and your place among the trees; find in it (`find.tsx`, which the
    header reaches too). `code`: a file's code, its lines and units, and the history lane at their
    left. `notes`: the notes written into a review, and the seam the canvas walks through.
    `focus`: what an agent folded away, the view a file's code shows in (Focus, Diff or File), and
    an agent's choice of view reaching a page that is open (decision 0016).
- `components/`: the controls the features are built from. Each is a ui-sdk part with its look.
  `markdown.tsx` draws Markdown somebody else wrote, raw HTML as text, and a `mermaid` block
  as the diagram the engine drew (`diagram.tsx`).
- The page parses no code and draws no diagram itself: the engine gives the syntax colours of the
  code it sends (`Tokens`, from `core/src/syntax/highlight.ts`), and draws diagrams with pele
  (`core/src/diagram.ts`), for every host (decision 0019).
- `data/`: what is read from the host. `queries.ts` has a query for each thing, `load.ts` reads the
  change, and the hooks in `change.ts` give it to a feature.
- `theme/`: the variables every style uses (`tokens.stylex.ts`), and how a host's theme sets them.
- `hotkeys.ts`: every key, named. `lib/`: small things with no better home.
- What has no need of React or of a page stays outside the app, in `packages/ui/src/model`, with
  its tests in `packages/ui/test`: the outline's order, the canvas's layout, the code's rows and
  what stands under them, notes, follow-ups, what an agent folded, history, comments and the answer,
  the language servers.

The app's tests are in `packages/cli/test`, one file for each part (`app`, `header`, `code`,
`canvas`, `comments`, `history`, `lookups`, `servers`, `notes`, `walk`, `share`, `focus`, `threads`): a real browser, on
the page the real server gives and on a shared file. `ui.test.ts` drives it on a large change when a
clone of gram is at `/tmp/raven-scratch/gram`.

A file can have thousands of lines, so a line is drawn again only when what it shows changes
(`features/code/line.tsx`): what changes beside the lines (a note, a comment, the history lane) is
drawn without drawing them.

### No effect hooks

`useEffect`, `useLayoutEffect`, `useInsertionEffect` and any other `use*Effect` hook are banned,
and the linter refuses them. There is almost always a better way:

- An event handler, for what happens because the person did something.
- A value worked out while rendering (`useMemo` when it is costly), for what follows from props or state.
- A route loader or TanStack Query, for data.
- `useSyncExternalStore`, for a value that lives outside React.
- A ref callback, for what an element needs done when it arrives, and undone when it goes.
- A `key`, to start a component's state afresh.

### Where state lives

State that should survive a reload, or reach somebody else in a link, is a TanStack Router search
param (`routes/index.tsx`). Everything else is `useState`. A control whose value is in the address
shows what was chosen at once, through `usePending` (`lib/pending.ts`): the address takes a moment
to follow.

### Styles

StyleX, written beside the part they style: `const styles = stylex.create({...})` at the foot of
the file, and `{...stylex.props(styles.a, on && styles.b)}` on the element. Its guide for agents
is `packages/docs/static/llm/stylex-authoring.md` in github.com/facebook/stylex. Here besides:

- Colours and fonts come from `theme/tokens.stylex.ts`, never written out in a part. So do the measures
  a host may set: the sizes of text, the height, corners and padding of controls, and the corners and
  inset of what holds them. A size between two of them is a step from one (`calc(${font.size} + 3px)`).
- A part's state is styled from the attribute ui-sdk puts on it, as a condition of the value:
  `color: { default: color.textMuted, '[data-checked]': color.text }`.
- Longhand properties (`paddingInline`, `borderTopWidth`), as StyleX asks.
- Nothing is styled from outside it. `styles/base.css` holds the few rules no part owns, every one
  under `.raven-root`. A test checks that the app's stylesheet reaches nothing outside the app.
- A part that takes styles from its user takes them as `style?: StyleXStyles`, and applies them last.

### ui-sdk

Before using ui-sdk, follow the ui-sdk skill if it's installed, and read
`node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search
`node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

A sheet over the review is `components/sheet.tsx`: ui-sdk's dialog kept inside the app (`inline`),
so that inside somebody else's page it covers the app and not their page.
