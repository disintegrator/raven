# 0015 The review app in React, and what it is built from

Status: decided on the branch `react-ui`, 2026-11-28, and built there. Taken over the same day:
the React app is the only review app, and every host mounts it (the command's page, a shared file,
Paseo's panel). The plain DOM app is gone. It does all the DOM app did: the header and the outline,
the code of a file as its diff or whole, the canvas and its side trips, comments and the review's
answer, line history, notes and walking a line of inquiry, the language servers, the choice of
base, sharing, and what is said at the app's foot. `AGENTS.md` says where things go in it.

## Question

The review app is 2,600 lines of plain DOM in one function (`packages/ui/src/dom/app.ts`), styled
by one stylesheet written as a string. It is to be rebuilt in React and laid out as an
application. From which libraries, given the three places it has to run: the page the command
serves, a shared review opened from a file on disk, and a panel inside Paseo?

## Decision

1. **TanStack Router, without TanStack Start.** What Start adds to its router is a server (pages
   rendered there, functions called there). Only the command's page could use one: a shared file
   has no server, and Paseo's panel has Paseo's. The router works in all three. Each host says
   where the router may keep its place: the address in the command's page, the fragment (`#/…`)
   in a shared file, memory in Paseo's panel, where the address is Paseo's. Should raven ever
   serve reviews from a server of its own, Start goes on top and the routes stay as they are.
2. **State that should survive a reload, or reach somebody in a link, is a search param** of the
   router. Everything else is `useState`. The command's page is served with a key in its address
   (`?t=…`): the app is told which params are the host's, keeps them in every address it writes,
   and no route reads them.
3. **TanStack Query for data, not TanStack DB.** DB works here, and costs 345 KB where Query costs
   36 (see below): it needs Query under it to load over raven's calls. raven's data is small, one
   person's, and mostly read. Comments, read marks and notes are written with mutations.
4. **TanStack Form for every form**, from the first. The forms there are today are small (a
   comment, a rule for generated files, a reader's name), and one way of writing a form was
   chosen over the 62 KB it costs.
5. **TanStack Markdown wherever Markdown is shown.** It leaves raw HTML as text unless told
   otherwise, which is what a pull request's description needs. A note stays plain text
   (decision 0014, point 13) until that is decided again.
6. **TanStack Hotkeys for keys.** A key is registered on the app's own element, so that it works
   while the focus is in the review and Paseo's keys stay Paseo's. Every key has a name
   (`hotkeys.ts`), and the part that acts on a key registers it.
7. **ui-sdk for how a control behaves, StyleX for how it looks.** ui-sdk shows a popup in the
   browser's top layer, which Paseo's pane does not clip, and can keep a dialog inside the app,
   so that a sheet covers the panel and not Paseo. StyleX was chosen over Tailwind, which was the
   first choice, because the app runs inside other people's pages. Tailwind's classes (`.flex`),
   its variables (`--spacing`) and its reset are the page's, shared with whatever else is on it:
   scoping its classes under the app's root kept ours from reaching out, and nothing kept another
   plugin's from reaching in. StyleX names a class by what it declares (`.rv78zum5` is `display: flex`), and
   its variables likewise, so the only way to meet one is to declare the same thing. It needs no
   helper to merge classes: the last style given wins.
8. **React is what the code is written against. The browser scripts are built with TanStack
   Redact standing in for it.** Redact is not a compiler: a bundler plugin puts it where `react`
   and `react-dom` are imported. It renders in one pass, with none of React's scheduling. The same
   code builds with React itself (`RAVEN_RUNTIME=react`), which is the way back if Redact lets us
   down. A test runs the shared file with both.
9. **No effect hooks.** `useEffect`, `useLayoutEffect`, `useInsertionEffect` and anything else
   named `use*Effect` are refused by the linter, from any package and by any route (a named
   import, a namespace import, `React.useEffect`). `AGENTS.md` lists what to use instead.
10. **A host mounts the new app as it does the old one**: `mountReview(container, client, theme)`,
    with a fourth argument for where the router keeps its place. A host knows nothing of what the
    app is built from. The app comes to a host as one script with its stylesheet inside it, which
    it adds to the page when it is mounted: Paseo compiles no CSS for a plugin, and a shared
    review is one file.
11. **Vite builds the app's scripts** (`packages/ui/build.ts`), since the router's, StyleX's and
    Redact's plugins are Vite plugins. Bun still runs everything else. A release has the scripts
    built in and no Vite; from source, a script is built on first use and kept on disk until what
    it was built from changes (decision 0010).

## What changed in the repository

- `packages/ui/src/app` is the new app, and `packages/ui/src/model` what it needs that has no need
  of React: how the outline groups and orders the files and counts progress (`outline.ts`), how the
  canvas is laid out (`canvas.ts`), the code's rows and what stands under them (`code.ts`), notes,
  line history, comments and the answer, the bases and the language servers, each with its tests in
  `packages/ui/test`.
- `packages/cli/src/web`: `main.ts` (the page) and `viewer.ts` (the shared file) mount the app.
- React 19.3.1 is the workspace's React, named in the root `package.json` so that one copy is
  installed for the app and everything it uses. The Paseo plugin keeps its own 19.1.0 beside it,
  for its types: Paseo supplies React to a plugin when it runs.
- `.oxlintrc.json` has the rule of point 9. It also refuses a namespace import or an `export *`
  of a package, since either would carry the hooks in. StyleX, which is written through its
  namespace, is let through.
- The Paseo panel had the only three effects (`packages/paseo-plugin/client/panel.tsx`). They are
  refs now: each does its work when its element arrives and undoes it when the element goes.
- `AGENTS.md` holds the rules, and `CLAUDE.md` reads it in. The ui-sdk skill is in
  `.claude/skills/ui-sdk`, recorded in `skills-lock.json`. TanStack Intent, which finds the skills
  the TanStack packages come with, is a dependency, and `package.json` lists whose it may read.

## Different from the DOM app, on purpose

- More is in the address: the file that is open and the unit in focus, whether files show as their
  diff or whole, how the files are listed, what the change takes in, the sheet that is open, the
  line of inquiry walked, and whether the code shows its history (`history=false` when it does not).
  A file in the outline and a unit under it are links. The DOM app kept the diff or whole choice in
  the browser, for each pane, and showed line history again on every load.
- Diff or whole is one choice for every file, the address's, and not each pane's own. A folded run
  opened, or find gone into folded lines, still shows that one file whole until it is chosen again.
- The rules sheet stays open when a rule is added: the rule appears in its list. The DOM app closed
  the sheet and said so in a toast.
- A rule with no pattern is told so under the field. The DOM app put the focus back in it.
- One file is "1 file".
- A pane's widths are a group of three named for its file ("Width of calc.go"), and Diff | File a
  group named for the file when it is not your place: each control has a name of its own, for the
  bridge that lists them to an agent.
- What the app says is said in a list at its foot, where a screen reader hears it (ui-sdk's toast),
  and not over the code.
- A lookup's text-search answer is held back for up to 180 ms while the language server is asked:
  a server that is up answers in that time, and only its answer is drawn, with no flash of the
  other.
- Walking a line of inquiry sets the file and the inquiry in the address in one step. In a copy, a
  stop the copy cannot show goes again with the reason, as a side trip asked for there does.
- A pull request's description is Markdown, drawn by TanStack Markdown (decision point 5), where
  the DOM app showed its text. Raw HTML in it stays text, its links open in a new tab with
  `rel="noopener noreferrer"`, and an image in it is a link to the image: the page fetches nothing
  for a description. A commit's message, and a note, stay plain text.
- The history of a file's lines is read once its code is there, and the reader's place is kept when
  it arrives: what is said above removed lines moves nothing in view. The DOM app put it in where it
  fell. Turned off, the lane is as wide as nothing, and the commits named in it stay, so that turning
  it on again draws no lane anew.
- Escape in a comment being written, or in find, is theirs alone. The canvas's Escape goes back to
  your place only when nothing has taken the key for itself.
- Find is open or closed for each file open on the canvas, for as long as the page is: the header's
  Find and / open it in your place, and go back into its field when it is open.

## Measured

One script, minified, built by Vite 8.4.0 for production. Each line after the first two is what a
library adds to the runtime under it.

| | Minified | Gzip |
| --- | ---: | ---: |
| React 19.3.1 (`react`, `react-dom/client`) | 218 KB | 67 KB |
| Redact 0.3.1 in its place | 52 KB | 20 KB |
| TanStack Router | 76 KB | 26 KB |
| TanStack Query | 36 KB | 10 KB |
| TanStack DB, on its own | 275 KB | 79 KB |
| TanStack DB over Query | 345 KB | 99 KB |
| TanStack Form | 62 KB | 15 KB |
| TanStack Hotkeys | 31 KB | 11 KB |
| TanStack Markdown, for React | 17 KB | 7 KB |
| StyleX, what it leaves in the script | 2 KB | 1 KB |
| clsx and tailwind-merge, which Tailwind would have needed | 29 KB | 9 KB |
| ui-sdk: a segmented control | 46 KB | 17 KB |
| ui-sdk: a popover | 130 KB | 46 KB |
| ui-sdk: a segmented control, a popover, a dialog and a tooltip | 171 KB | 60 KB |

And the page's script as it stands:

| | Minified | Gzip |
| --- | ---: | ---: |
| The DOM app, all of it | 276 KB | 98 KB |
| The new app so far, on Redact | 485 KB | 160 KB |
| The same on React | 652 KB | 208 KB |
| The whole app, on Redact, 2026-11-28 | 868 KB | 295 KB |
| The same on React | 1,037 KB | 343 KB |

A shared review carries the script inside its file, not compressed. The whole app, measured as the
page's script with its stylesheet in it, is three times the size of the DOM app. That is the price
of this decision, and Redact takes 169 KB off it. `share.test.ts` keeps the viewer within 5% of
what it is when the app took over.

When it took over (2026-11-28), built as a release builds them:

| | Minified | Gzip |
| --- | ---: | ---: |
| The page's script | 874 KB | 292 KB |
| The script in a shared file | 879 KB | 294 KB |
| Paseo's panel client, as Paseo's compiler leaves it (the DOM app's: 338 KB, 108 KB) | 1,023 KB | 330 KB |
| The Linux arm64 binary (with the DOM app: 110.7 MB) | 111.9 MB | |

## Checked

- In the repository, in Chrome, on the page the real server gives and on shared files built with
  Redact (and once with React), a test file for each part (`packages/cli/test`; they were named
  `react*.test.ts` until the app took over):
  - `app.test.ts`: the files in the order they are read; the open file, the way of listing and the
    sheet in the address, beside the page's key, across a reload and a step back; keys while the
    focus is in the app, and none while it is elsewhere on the page or a sheet is open; a file marked
    viewed by its button and its key, struck through in the outline on one line; a rule added and
    refused and taken away, and the skipped files with their reasons; a skipped file shown once; the
    theme the address names; every rule of the stylesheet tried on the page, none reaching outside
    the app; a shared file across a reload, built with Redact and with React, every control named.
  - `code.test.ts`: a file as its diff or whole, the change marked and the reader's place kept;
    a folded run opened where its button was; the choice in the address; units headed and marked
    viewed; find in file, into folded lines; the unit the address names scrolled to.
  - `canvas.test.ts`: side trips as a tree on lanes, forks, the trail bar, the map and its
    close buttons, closing one pane or a branch, widths, files as roots of trees of their own, the
    outline pinned, folded and floating, a skipped file peeked at, the canvas kept with the review and
    a record from a newer raven never saved over, a copy's side trips; your place keeping its width as
    a trip opens; a place already open gone back to.
  - `lookups.test.ts`, `servers.test.ts`: text search at once and the server's answer in
    its place, a pane with no server, a repository's own server asked about, the Lookups sheet.
  - `comments.test.ts`, `header.test.ts`: the composer and its Escape, comments under
    their lines and in the sheet, a copy's comments; somebody waiting, the answer given, the page
    that ends it, the background process across commands; what the app says at its foot.
  - `notes.test.ts`, `walk.test.ts`: notes arriving and shown under their lines, the
    reviewer's own, stale notes, a copy's notes; walking a line of inquiry as panes, from stop to
    stop, from outside the change and into another file of it; Escape in a composer or in find.
  - `history.test.ts`: the lane beside each line and its commits; what is said above removed
    lines; line history off and on, in the address; a unit's history, a commit and its pull request
    through a stand-in for GitHub, a description with raw HTML and a script shown as text, a squash
    merge's message shown once; the history of a place in a side trip; a copy's history.
  - `share.test.ts`: a review shared as a file, signed and saved back.
- `packages/ui/test`: the outline, the canvas's layout, the code's rows, notes, history, words.
- On gram#8377 (102 files, 12,000 changed lines; `ui.test.ts`, headless Chrome on the dev box): the
  page to its first file drawn (972 lines) in about 1.0 s; a rewritten file of 527 rows opened whole
  to its line history drawn in 0.2 s; a generated file of 8,787 lines peeked at in a side trip in
  0.2 s. Find, side trips and their tree, comments, marks, the rules sheet, line history and a
  commit, the outline anchored, folded and floating, and the light theme, as on the small
  repositories.
- A file of 5,000 lines (5,868 rows) shown whole with line history on, built with Redact, in
  headless Chrome on the arm64 dev box: drawn in about 1.5 s from the page's address; the history
  arrives about 0.45 s later (git blame included), when only the lanes and what is said above
  removed lines are drawn. Turning line history off or on takes 0.8 to 1.3 s, of which 0.4 s is what
  any change of the address costs on that file; the rest is the notes above its hundreds of runs
  of removed lines.
- In a scratch project, before any of it was written: everything chosen, and DB, built with React
  and with Redact and opened from a file. StyleX styling a ui-sdk part by the attribute its state
  puts on it. A host's theme set through StyleX's variables at the app's root.
- The linter, against each way of reaching an effect hook.
- The Paseo panel with refs for its effects: it type-checks, builds as the npm package, and
  compiles with Paseo's own compiler.

## Not tried

- The app in Paseo's panel, and the panel with refs for its effects, opened in Paseo. The panel's
  client compiles with Paseo's own compiler, as a package and as a directory install with the app
  built and without it (then it says what to run), and nothing more.
- Any of this in Safari or Firefox. Redact names both as not yet verified for parts of what it does.

## Taking over (2026-11-28)

- **One app.** `RAVEN_UI`, `scripts/build.ts --app` and `scripts/build-paseo-plugin.ts --app`, the
  switch in the panel's `client/web.ts`, and the `.react` entries are gone. `packages/ui/src/dom`,
  the `@raven/ui/dom` export and its type check are deleted.
- **The command** builds the page's and the shared file's scripts with Vite, from source, and keeps
  them in `node_modules/.cache/raven` (`packages/cli/src/bundle.ts`): a build takes about 0.9 s, and
  every process run from a checkout paid it. A release builds them in, with no Vite in the binary,
  and lists what they are built from in its notices.
- **Paseo's panel** mounts the app built ahead of time: `bun run build:paseo-app` for a directory
  install, before each reload that should show a change to the app; the npm package builds it in.
  Without it the panel says what to run.
- **CI** builds the panel's app in the Build job, before the plugin package. It installs no browser:
  the browser tests run there only where the runner has Chrome at `/usr/bin/google-chrome`.
- **Tests.** What the DOM app's browser tests checked and the new ones did not is in them now: the
  page's title, the page following the system's theme, the page saying its server has gone, the
  waiting bar following a comment written in the page (`header.test.ts`); a copy switched to its
  whole file and back, its side trips (a place among them) opened again in it, and a comment taken
  back in from a copy as its reader's "from a shared copy" (`share.test.ts`); the scripts kept free
  of the schemas and the engine, read from what Vite says each holds, and the viewer's size. The
  DOM app's own browser tests (`answer`, `canvas`, `lookups`, `notes`, `wholefile`, and the browser
  part of `share`) are deleted, and `ui.test.ts` drives the new app on gram.
- **A last look**, on a small change and on this branch against `main`, dark and light, wide and at
  900px, every key and every button of the header once, with no page error: a change with no files
  at all said that the rules skipped them all. It says "No changes to review." now, as the DOM app
  did (`app.test.ts`).

## Not built

- A browser in CI of our own: the browser tests depend on the runner's image.
