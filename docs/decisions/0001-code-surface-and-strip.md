# 0001. Code surface and the strip of panes

- **Status:** proposed. This is the written decision for M0 spikes (a) and (d).
- **Changed by 0022 (2026-12-07):** the canvas no longer snaps across to a pane when a scroll ends;
  it still settles on a lane.
- **Superseded in part by 0005 (2026-11-26):** the strip of panes became a canvas of trees, one for
  each opened file. What this document found about the surface still holds: plain DOM in one host
  `View`, snapping in JavaScript, wrapped lines, hover cards on `document.body`, and the keys.
- **Date:** 2026-11-26
- **Plan sections:** "5. Side trips: a strip of panes", "6. Rendering", Milestones M0 (a) and (d), Risk 1.
- **Prototype:** `spikes/strip-web/`.
  - `npm run build` writes `dist/index.html`, which opens from `file://`.
  - `npm test` builds, then repeats every measurement below.
- **Measured in:** headless Chromium 158.0.8127.18 (Playwright, `~/.cache/ms-playwright/chromium-1254`), Linux arm64. The input was synthetic, sent through CDP.
- **Paseo source read:** the source checkout and the installed 0.17.3 runtime.
  - The checkout is v0.14.0-beta.1-2-g8419c2122, dated 2026-10-27.
  - The installed runtime is 0.17.3: compiled server, web app bundle and plugin SDK.
  - Where the two differ, this document says so.

**Path abbreviations used below**

| Name | Path |
|---|---|
| `CHECKOUT` | `/home/devbox/.paseo/plugins/pdf-panel/98e334ea-8394-4e6a-b90c-96db4809a33c/checkout` |
| `APP` | `CHECKOUT/packages/app/src` |
| `RT` | `~/.local/share/mise/installs/npm-getpaseo-cli/0.17.3/node_modules/.mise` |
| `SERVER17` | `RT/@getpaseo+server@0.17.3_…/node_modules/@getpaseo/server/dist/server` |
| `SDK17` | `RT/@getpaseo+plugin@0.17.3_…/node_modules/@getpaseo/plugin/dist` |
| `WEB17` | The 0.17.3 web app: `SERVER17/web-ui/_expo/static/js/web/index-9cce17afcf97bbe8969f366b60184a41.js` |
| `CMV` | `spikes/strip-web/node_modules/@codemirror/view/dist` (version 6.44.1) |

## Decision

On web and desktop, the review surface is **one plain-DOM strip**. `client/web.ts` creates it on the DOM node of a single React Native `View`. Each pane holds a read-only CodeMirror 6 editor.

This works inside Paseo's plugin pipeline. Paseo 0.17.3's own compiler compiled the prototype, and the result ran the way the app runs plugin bundles.

Five rules make the strip work:

1. **Keep CodeMirror's scrolling inside the editor**, using an `EditorView.scrollHandler`. Without it, opening a pane does not reveal the new pane.
2. **Snap the strip in JavaScript** when a scroll ends, not with CSS `scroll-snap`. CSS snapping pulled every wheel notch and every small swipe back to the pane it started from.
3. **Wrap lines in panes.** Otherwise the editor's own horizontal overflow takes horizontal swipes away from the strip.
4. **Put hover cards on `document.body`** with `position: fixed` and a z-index of 2 or more. Paseo's pane container clips anything inside it.
5. **Keep editors live only for visible panes plus one pane on each side.** Park the rest and keep only their scroll position.

For keys:

- The plain letters `h`, `l`, `j`, `k`, `v`, `t`, `x`, `w` and `r` are free.
- `?` and Escape are only safe while keyboard focus stays inside a CodeMirror editor.

## Answers at a glance

| # | Question | Answer |
|---|---|---|
| 1 | Do CodeMirror panes in a strip work? How should the strip be built? | **Yes.** Build a plain DOM scroller inside one RN `View`, not RN Views or `ScrollView`. Apply the five rules above. |
| 2 | Which keys conflict with Paseo? | **Free:** plain `h l j k v t x w r`. **Free in an editor:** Ctrl/Cmd+F. **Conditional:** `?` is taken when focus is not in an editable element. Escape can also interrupt a running agent while Paseo still has the agent pane focused. **Always taken:** Cmd/Ctrl+K, T, W, L and Shift+F. |
| 3 | Are hover cards clipped inside a Paseo panel? | **Yes** if placed inside the panel: the pane has `overflow: hidden`. **No** if appended to `<body>` with `position: fixed` (measured: 100% of the card visible, against 14% when mounted inside the pane). |
| 4 | What does each live editor cost? Is lazy creation needed? | About **0.3 MB of JS heap and 1,350 DOM nodes** per editor. Creation takes **4–5 ms**, and a click shows the new pane in its first frame about **27 ms** later. Lazy creation is needed for DOM size and because Paseo keeps hidden tabs mounted. **Threshold:** visible panes plus half a strip width on each side, with a hard cap of 8. |
| 5 | Spike (d): do file links open Paseo's file tab? | **Yes.** A `[text](path.go:471)` link rendered by the host `Markdown` in a workspace panel opens Paseo's file tab with line 471 centred. Paths resolve against the workspace directory. There is no other plugin API for this. |
| 6 | What else threatens the plan? | CSS snapping fights mouse and trackpad input; scroll calls inside CodeMirror leak out of the editor; the bundle weighs about 557 KB and is sent uncompressed; hidden tabs and compact mode remount or hide the panel; the pane focus model. **Fallback:** the standalone strip served by `cli serve`. |

---

## 1. CodeMirror panes in a horizontal strip

### Answer

Yes. Build the strip as plain DOM and mount it once on a React Native View.

### Evidence: Paseo's plugin build (Paseo question 1)

**Compile options.** The checkout's `packages/server/src/server/plugins/compiler-build.ts:335-367` calls esbuild with these options:

- `bundle: true`, `format: "cjs"`, `jsx: "automatic"`
- `loader: { ".svg": "text" }`
- `platform: "neutral"`, `target: "es2020"`
- `mainFields: ["module", "main"]`
- `supported: { "async-await": false }`
- `treeShaking: true`, `write: false`
- externals: the SDK specifiers, `react`, `react/jsx-runtime`, `react-native`, `zod` and `@tanstack/react-query`

The output is wrapped as `(function(require) { … })` (`:249-251`). The same options are in 0.17.3 at `SERVER17/server/plugins/compiler-build.js:294-325`. Version 0.17.3 adds one step, `minifyClientBundle` (`:219-233`, applied at `:331-333`). It uses `minifyWhitespace` and `minifySyntax` but `minifyIdentifiers: false`, with `charset: "ascii"` and inline legal comments.

**Can a plugin bundle CodeMirror? Yes, measured.** `spikes/strip-web/test/paseo-compile.mjs` imports `compilePlugin` from the installed 0.17.3 server and runs it on the prototype's plugin-shaped entry, `spikes/strip-web/index.client.tsx`. The run is local only: no daemon, no install. That entry pulls in `@codemirror/view`, `state`, `language`, `lang-go`, `search`, `commands` and the strip code. Results are in `test/results/paseo-compile.json`:

| Measure | Value |
|---|---|
| Compile time | 568 ms |
| Client bundle | 557,432 bytes |
| Gzip | 162,360 bytes |
| Brotli | 136,932 bytes |
| Boundary errors from Paseo's import checker | none |

The compiled bundle was then evaluated in Chrome the way `APP/plugins/evaluate.ts:534-535` does it: `globalThis.eval(bundle)(require)`. It used a host `require` that serves stubs of `react`, `react-native` and `react/jsx-runtime`. The bundle:

- registered its panel;
- mounted 2 panes with 2 highlighted editors in 54 ms;
- injected its styles from JS;
- removed its editors on `destroy()`;
- threw no page errors.

The lazy `require("./strip")` survives compilation (`evaluatesLazily: true`), so native never initialises CodeMirror.

**CSS imports are not supported. Styles must be injected from JS.** Both forms fail under Paseo's compiler (`test/fixtures/css-*`):

| Import | esbuild error |
|---|---|
| `import "./client/style.css"` | `Cannot import "…/style.css" into a JavaScript file without an output path configured` |
| `import css from "./client/style.css" with { type: "text" }` | `Importing with a type attribute of "text" is not supported` (esbuild 0.25.12, the version Paseo ships) |

`.svg` is the only text loader available. The prototype styles its editors with `EditorView.theme` (style-mod) and adds one `<style>` element for the strip, which is removed on destroy.

**There is no size limit, but bundles travel uncompressed.**

- The compiler has no size check.
- Every plugin's `clientBundle` is sent inside one `plugin.catalog.get.response` (`CHECKOUT/packages/server/src/server/session.ts:2586-2594`).
- The only cap is the 100 MiB WebSocket message limit (`CHECKOUT/packages/protocol/src/websocket-message-limit.ts:2`).
- There is no `perMessageDeflate` on the daemon's WebSocket server, and the relay sets `perMessageDeflate: false` (`CHECKOUT/packages/server/src/server/relay-transport.ts:52`).
- So the full ~557 KB goes to every client on each catalog fetch, phones included.

**How the official `markdown-panel` example mounts CodeMirror** (`CHECKOUT/plugin-examples/markdown-panel`):

- **Getting the DOM node.** `client/rich-markdown.tsx:23` holds `useRef<View>(null)`. `:143` renders `<View ref={parent} style={styles.editor} />` with `{ flex: 1, minHeight: 0 }` (`:104`). On react-native-web, that ref is the `<div>`.
- **Mounting.** `useLayoutEffect` (`:67-79`) calls `mountEditor(parent.current, …)` and destroys the editor on cleanup.
- **The platform gate.** `client/web.ts:12-75` is the only DOM module. It returns `null` unless `Platform.OS === "web"` (`:18`), and it `require`s the CodeMirror packages inside the function (`:19-27`), so native never evaluates them.
- **Creating the editor.** `new EditorView({ parent, … })` at `:29-60`.
- **Styles.** Styles come only from `EditorView.theme({...})`, coloured from Paseo's `theme.colors` (`:41-54`). The example also turns on `EditorView.lineWrapping` (`:39`).
- **Native fallback.** Native renders a plain `ScrollView` plus `Text` instead (`rich-markdown.tsx:149-169`), chosen by `props.layout.platform === "web"` (`:203`; `SDK17/client/contracts.d.ts:22`).
- **A caveat.** `theme` is in the effect's dependencies (`:79`), so a theme change destroys and recreates the editor. The real build should reconfigure the theme through a `Compartment` instead.

### Evidence: the prototype

**What was built.** `spikes/strip-web/client/strip.ts` and `client/code.ts`:

- **Panes.** Fixed-width panes, half the strip each, inside a horizontal scroller with `scroll-snap-type: x mandatory` and `overscroll-behavior-x: contain`.
- **Editors.** Each pane is a read-only CodeMirror 6 editor with:
  - line numbers;
  - `@codemirror/lang-go` highlighting;
  - a monospace font stack;
  - the dark palette;
  - CodeMirror search on Ctrl+F.
- **Navigation.** Clicking `decide`, `apply` or `failed` (plus two `statestore.go` names) inserts a pane directly right of the origin pane. The strip then slides until the new pane is fully visible.
- **Keys.** `h`/`l` move between panes and `Esc` goes back to the first pane.
- **Hover cards** appear after 300 ms.
- **A comment** is a block widget under line 188.
- **Lazy editors** are an option.
- **Real code.** The code shown is the real `gateway.go`, `certificate.go` and `statestore.go` from `/tmp/raven-scratch/gram` at commit 9b16c1d3b9, embedded at build time.

Bundle sizes come from `dist/size.json`:

| Bundle | Minified | Gzip | Brotli | Made of |
|---|---|---|---|---|
| Standalone page, fully minified | 469,573 B | 152,315 B | 131,408 B | 381 KB libraries, 67 KB embedded Go, 21 KB spike code |
| Paseo-compiled client entry (identifiers not minified, no Go) | 557,432 B | 162,360 B | 136,932 B | |

The largest library is `@codemirror/view` at 176 KB minified. `lang-go` plus `@lezer/go` add about 31 KB.

**Insertion.** Three fresh runs, each clicking `decide` (pane 0), then `apply` (pane 1), then `failed` (pane 2), at 1600×1000. Source: `test/results/measure.json`, section `insertion`.

| Check | Result |
|---|---|
| New pane lands directly right of the pane clicked in | 9 of 9 |
| New pane fully visible after the strip settles | 9 of 9 |
| No pane changed width | 9 of 9 |
| Click to pane in the DOM (median) | 13.1 ms |
| Editor construction (median) | 5.0 ms |
| Click to first frame (median) | 27.4 ms |
| Click to end of the strip's smooth scroll (median) | 522 ms. This is Chrome's smooth-scroll duration, not our work. |

**Bug found: CodeMirror scrolls the strip.**

- CodeMirror's `scrollRectIntoView` walks every scrollable ancestor. It stops only at a `fixed` or `sticky` element (`CMV/index.js:557-575`).
- When the new editor places line 207, it sets `strip.scrollLeft = 67` within 10 ms of the strip's own smooth `scrollTo(800)`. That cancels the smooth scroll, and mandatory snapping then returns the strip to 0.
- `npm run trace:scroll` (`test/debug-scroll.mjs`) prints the stack of that write.
- Result without a fix (`?contain=0`): `scrollLeft` 0 instead of 800, and the new pane stays off-screen.

**The fix.** It is the public facet `EditorView.scrollHandler` (`CMV/index.d.ts:1239`), implemented as `containScroll` in `client/code.ts`. It scrolls only `view.scrollDOM`.

- It must not call `coordsAtPos`. Handlers run in the update phase (`CMV/index.js:3528-3541`), and that call throws "Reading the editor layout isn't allowed during an update".
- Use `lineBlockAt` plus `documentTop` plus a DOM `Range` instead.
- With the fix, clicking text in a partly visible pane, then pressing ArrowDown five times, moved the strip 0 px (`focusClickOnPartialPane`). CodeMirror focuses with `preventScroll`.

**Snapping against wheel input.** Each case starts at `scrollLeft` 0 with 800 px panes. Sources: `test/results/measure.json`, section `wheel`, and `test/results/wheel-ticks.json`.

| Input (over a pane header) | CSS `mandatory` | CSS `proximity` | No snapping | JS snapping (`?snap=js`) |
|---|---|---|---|---|
| 1 Shift+wheel notch (deltaY 120) | 0 (sprang back) | 0 | 120 | **800** |
| 3 notches 60 ms apart | 0 | 0 | 360 | **800** |
| 5 notches 250 ms apart | 0 | 0 | 600 | 1600 (notches that arrive during a glide are merged) |
| 12 × deltaX 25 (300 px, trackpad-like) | 0 (peaked at 210) | 0 | 300 | **800** |
| 24 × deltaX 25 (600 px) | 0 (peaked at 261) | 0 | 600 | **800** |
| 40 × deltaX 25 (1000 px) | 0 (stuck at 266 while scrolling) | 0 | 1000 | **800** |
| One event of deltaX 1000 | 800 | (not measured) | (not measured) | (not measured) |

What the table shows:

- **CSS snapping.** Under CSS snapping, Chrome pulls the strip back toward the current snap point while the wheel input is still arriving. Wheel input that does not cross half a pane in a single event never advances the strip. That includes Shift plus wheel, which plan Risk 1 relies on for discoverability.
- **No snapping.** Without snapping, deltas add up exactly.
- **JS snapping.** The prototype's JS snapping (`client/strip.ts`, `snap: "js"`) waits until the wheel has been idle for 160 ms. It then glides to the next pane edge in the direction of travel when the move was under half a pane, and to the nearest edge otherwise.

**Horizontal overflow inside editors takes the swipe.** With unwrapped lines, `certificate.go` overflows its 800 px pane by 38 px. Horizontal wheel input or Shift plus wheel over code scrolled the editor by those 38 px, and the strip did not move:

- with CSS snapping, the strip stayed at 0;
- with JS snapping, one notch over code moved only the editor.

With `?wrap=1`, the same input over code moved the strip (sources: `wheel.lineWrapping` in `measure.json` and the `?snap=js&wrap=1` rows of `wheel-ticks.json`). A vertical wheel over code scrolled the editor only (+400 px), as it should.

**Narrow windows.** Half-width panes are 215 px at 430 px wide, about 20 columns of code (`screenshots/strip-430x900-half-*.png`). With `cols=auto` (one pane under 700 px), panes are 430 px (`strip-430x900-cols-auto-*.png`).

**Screenshots** (`spikes/strip-web/screenshots/`):

- `strip-1600x1000-initial.png` and `strip-1600x1000-trail.png`
- `strip-900x900-*.png`
- `strip-430x900-half-*.png` and `strip-430x900-cols-auto-*.png`
- `hover-card-body-900x900.png` and `hover-card-pane-900x900.png`
- `keys-comment-1600x1000.png`
- `mockup-*.png`: the approved mockup, for comparison

### Recommendation

Build the strip in DOM, created imperatively by the `client/web.ts` module, and mounted once on one host `View` (`flex: 1`). React keeps the header, trail bar and state (`useTabState`); the DOM strip owns the scroll position, pane order and editors.

Why not React Native Views or `ScrollView`:

- The panes must hold real DOM anyway, for CodeMirror.
- Every fix above is a DOM-level fix: the scroll handler, JS snapping on `scrollend`, `overscroll-behavior` and focus handling.
- RN-web's `ScrollView` exposes none of these, and it adds `transform: translateZ(0)`, which creates a new containing block (reported by the panel-container audit).

Rules for `ui/src/code/web` and `ui/src/strip`:

1. Install `EditorView.scrollHandler` (as `containScroll`) on every pane editor. Never call `Element.scrollIntoView` inside panes; it scrolls the strip and Paseo's containers as well.
2. Set `scroll-snap-type: none` on fine pointers. Snap in JS on `scrollend`, debounced until the wheel is idle, moving in the direction of travel. Step from the pending target so quick notches are not merged. CSS `mandatory` may still be right for touch (`@media (pointer: coarse)`); this was not tested.
3. Wrap lines in panes (`EditorView.lineWrapping`), as markdown-panel does.
4. Panes are one per screen under about 700 px, two on desktop and three from 2400 px (`cols=auto`).
5. Block widgets must use padding, not vertical margins. CodeMirror measures the border box, and margins shifted every gutter number below the widget by 16 px. After the fix the offset measures 0 px (`keys.commentWidgetGutter`).
6. Remove CodeMirror's `Escape → simplifySelection` binding from `defaultKeymap`. Otherwise the first Escape after a find only collapses the match.
7. In CI, call Paseo's own `compilePlugin` from the installed `@getpaseo/server`, as `test/paseo-compile.mjs` does, instead of copying its esbuild options. Paseo compiles plugin client code with its own esbuild 0.25.12, whatever esbuild the repository uses. For example, the `with { type: "text" }` import attribute fails there.

---

## 2. Keys

### Answer

- **Free in the panel:** plain `h`, `l`, `j`, `k`, `v`, `t`, `x`, `w` and `r`, and Ctrl/Cmd+F.
- **`?` and Escape:** they conflict when keyboard focus is on something that is not editable, such as a button or the strip itself.
- **Never usable:** Cmd/Ctrl+K, T, W, L and Shift+F.
- **Compact layouts:** Paseo's own shortcuts are switched off entirely there.

### Evidence

How Paseo handles keys:

- **One global listener.** A single `keydown` listener sits on `window` in the **capture** phase (`APP/hooks/use-keyboard-shortcuts.ts:397`).
- **Handled keys never reach a plugin.** A binding that matches calls `preventDefault()` and `stopPropagation()` by default (`APP/keyboard/keyboard-shortcuts.ts:1425-1426`). In 0.17.3 the stop is `stopImmediatePropagation()`, according to a grep of `WEB17`.
- **Off on phones and compact windows.** Shortcuts are disabled on native and compact layouts: `return !native && !isCompact;` (`APP/keyboard/availability.ts:13`).
- **Focus scope.** It is computed in `APP/keyboard/focus-scope.ts:31-81`. Inputs, textareas, selects and `isContentEditable` elements (`:70`) count as "editable", so CodeMirror's `.cm-content` is editable. A focused `div` with a tabindex, or `<body>`, counts as "other".
- **No plugin shortcut API.** The 0.17.3 SDK has none, which confirms plan §6.

| Key | Paseo binding | Focus in CodeMirror or its search field | Focus on a non-editable element in the panel |
|---|---|---|---|
| `h l j k v t x w r` (plain) | None. `keyboard-shortcuts.ts` has no bare-letter combos. | Free | Free |
| `?` | `Shift+?` opens Paseo's shortcuts dialog in scope "other" (`keyboard-shortcuts.ts:888-901`) | Free | **Taken.** Paseo's dialog opens and the event stops. |
| Escape | `agent.interrupt` in scopes "message-input" and "other", with `preventDefault: false` and `stopPropagation: false` (`:1139-1151`) | Free | **Both handlers run.** It cancels a running agent if Paseo's *focused pane* is that agent (`APP/composer/index.tsx:559-566`). |
| Ctrl+F, or Cmd+F on macOS | No global binding. Pane finds listen only while their own pane is focused. Chat find uses a document capture listener gated on `active && isInteractive` (`APP/agent-stream/chat-find/index.web.tsx` around `:105-116`; `isInteractive` comes from `usePaneFocus`, `APP/panels/agent-panel.tsx:309`). Shortcut check: `APP/pane-find/find-shortcut.ts:16-24`. | Free when our panel holds Paseo's pane focus | Same |
| Cmd/Ctrl+Shift+F | Toggles focus mode in every scope (`:1004-1025`) | Taken | Taken |
| Cmd/Ctrl+K, T, W, L | Command Center (`:867`, `:878`), new tab (`:392`, `:403`), close the current tab, which would be the review itself (`:504`, `:515`; desktop only), and focus the agent composer (`:1055`, `:1067`) | Taken | Taken |
| Space | Voice mute in scope "other" (`:1163`), while a composer is active | Free | Possibly taken |

**The pane-focus trap.** Paseo moves its "focused pane" on capture-phase `pointerdown` and `focusin` on the pane element (`APP/components/split-container.tsx:646-661`). It does **not** move it for targets matching `a, button, select, [role='button'], [role='link'], [data-paseo-pane-focus-exempt='true']` (`APP/components/split-container-pane-focus.ts:1-8`).

So if the user only clicks buttons in our panel (close, trail chips), the agent pane stays "focused". Three things then go wrong:

- Escape cancels a running agent *and* moves our strip;
- Cmd/Ctrl+F opens chat find;
- Space can be eaten.

**User rebinding.** Users can rebind any Paseo shortcut, even to a bare letter (`buildEffectiveBindings`, `keyboard-shortcuts.ts:1228`, as reported by the keyboard audit).

**What the prototype measured** (`measure.json`, section `keys`, all with focus inside CodeMirror):

- From pane 2 at 1600 px:
  - `h` → pane 1 (no scroll);
  - `h` → pane 0 (strip slides to 0);
  - `l` ×3 → pane 3 (strip slides to 1600);
  - `Esc` → pane 0 (strip at 0).
- Typing `x` left the read-only document unchanged.
- Ctrl+F opened CodeMirror's search in the focused pane only, with focus in its input.
- Typing `failed` (which contains `l`) into the search field and `hello l h` into the comment textarea moved no panes.
- Enter selected a match and scrolled the editor, not the strip.
- After the find, Escape closed the search. The next Escape went home.
- Ctrl+F with focus on a trail button opened search in the active pane.

### Recommendation

- **Keep the plan's keys.** `h` and `l`, and `j k v t x w r` if needed, live in one bubbling-phase `keydown` listener on the panel root. As in the prototype, it skips events that are `defaultPrevented`, events during IME composition, and typing targets (`input`, `textarea`, `.cm-panel`, widgets).
- **Focus discipline.** Keep keyboard focus inside a CodeMirror editor. After any button or trail click, call `view.focus()` on the active pane. The `focusin` event moves Paseo's pane focus to our panel, which defuses Escape, Ctrl+F and Space. Keep `EditorView.editable` true. `editable.of(false)` would move the editor into the "other" scope and expose `?`, Escape and Space.
- **`?` help.** Bind help to `?` only inside editors, and also provide a visible help button.
- **Never bind** Cmd/Ctrl+K, T, W, L or Shift+F.

---

## 3. Hover cards and the panel container

### Answer

- **Inside the panel:** a card placed in the panel is clipped at the pane edge.
- **On `<body>`:** a card appended to `<body>` with `position: fixed` is never clipped and sits above the panel.
- **Gestures:** no host gesture competes with a horizontal scroller on wide layouts. On compact web layouts, only the outer 32 px edges are contested.

### Evidence

**Mount chain.** On wide web and desktop layouts:

1. The workspace route renders a `RetainedPanel`.
2. Inside it, `SplitContainer` renders the pane `View` (`APP/components/split-container.tsx:749`).
3. The pane has style `pane: { position: "relative", flex: 1, minWidth: 0, minHeight: 0, …, overflow: "hidden" }` (`:848-855`).
4. Inside the pane: `paneContent`, then `WorkspacePanelHost`, then a `MountedTab`'s `RetainedPanel`.
5. That renders `PluginPanelBody`, registered by `definePanel("plugin", …)` (`APP/plugins/workspace-panels/panel.tsx:179`).
6. `PluginPanelBody` renders `<Component {...props} />` (`:97`) inside `SurfaceErrorBoundary`, `PluginInstallationProvider` and `PluginClientStateProvider` (`:120-130`). None of these add DOM.

The host gives the plugin root no style, so set `flex: 1` on it.

**Clipping.**

- **Page roots.** `html`, `body` and `#root` have `overflow: hidden`, and the page has `overscroll-behavior: none` (`CHECKOUT/packages/app/public/index.html:27-28,50`). `SERVER17/web-ui/index.html` has the same lines.
- **Containing blocks.** The panel-container audit found no `transform`, `filter`, `contain` or `will-change` between the workspace and the pane. A `position: fixed` element on `<body>` is therefore positioned against the viewport.
- **Same document.** Plugin code runs in the app's own document: no iframe, indirect `eval` (`APP/plugins/evaluate.ts:534-535`).
- **Paseo's overlay root** is `position: fixed` with `z-index` 1 (`APP/lib/overlay-root.ts:33-43`), so cards need z-index ≥ 2.
- **The popover attribute.** Paseo already expects plugins to use the HTML `popover` attribute: "plugins draw their panels this way, since they cannot register" (`overlay-root.ts:118`). Its key handler leaves keys to an open DOM popover (`APP/hooks/use-keyboard-shortcuts.ts:324`, `keyBelongsToDomPopover`).
- **The Explorer dock** applies `transform: translateX(0)` and `overflow: hidden` (`APP/mobile-panels/presentation.tsx:41,132`, as reported by the panel-container audit). A `fixed` element *inside* an Explorer-docked panel would be contained; one appended to `<body>` is not.
- **No overlay primitive.** The 0.17.3 SDK's `client/ui` exports no tooltip, popover or portal component.

**Measured in the prototype** at 900×900 (`measure.json`, section `hover`; screenshots `hover-card-body-900x900.png` and `hover-card-pane-900x900.png`):

| Placement | Link near the strip's right edge | Link near the strip's bottom edge |
|---|---|---|
| `<body>`, `position: fixed`, clamped to the viewport | 100% visible. The card extends 42 px left of its pane. | 100% visible. The card flipped above the link. |
| Inside the pane, `position: absolute` | 14% visible (clipped) | 14% visible (clipped) |

The card appeared after 305–317 ms of hovering. There was no card at 150 ms and there was one at 400 ms.

**Gestures.**

- **Wide layouts:** no swipe, pager, `PanResponder` or wheel handler competes. The compact gesture detectors are gated off; the panel-container audit cites `APP/app/_layout.tsx:511` and `:563-567`.
- **Compact web:**
  - The sidebar opens on a touch that starts within 32 px of the left edge.
  - The Explorer opens on a touch that starts within 32 px of the right edge (`APP/mobile-panels/gestures.ts:12,87,279`; `MOBILE_WEB_EDGE_SWIPE_WIDTH = 32`).
  - While the Explorer overlay is open, a rightward swipe inside an Explorer-located panel closes it (reported by the panel-container audit).
- **Electron:** the checkout's `packages/desktop/src` has no `swipe`, `app-command` or `scrollBounce` handling (0 grep hits). Back-swipe is also stopped by `overscroll-behavior: none` on the root.

**Lifecycle.**

- Hidden tabs stay mounted with `display: none` (`APP/components/retained-panel.tsx:50-68`), up to 3 per pane (`APP/screens/workspace/workspace-panel-host.tsx:110-115`).
- Plugins get no visibility signal.
- Switching to a compact layout swaps the subtree, so the panel remounts (`APP/screens/workspace/workspace-screen.tsx:3531-3588`, as reported by the panel-container audit).

### Recommendation

- Render hover cards and other floating UI on `document.body`, either as `position: fixed` with `z-index` ≥ 2 and clamped to the viewport (as the prototype does), or as `popover="manual"` (the top layer).
- Remove them on unmount and on strip scroll.
- On Electron, add `-webkit-app-region: no-drag` to cards that can overlap the tab row's drag regions.
- Give the host `View` `flex: 1` and `minHeight: 0`.

---

## 4. Memory and time per live editor

### Answer

- **Memory:** about 0.3 MB of JS heap and about 1,350 DOM nodes per live editor, at 1000 px pane height.
- **Time:** creating an editor takes 4–5 ms, and the first frame comes about 27 ms after a click.
- **Lazy creation:** yes. JS heap is not the reason; DOM size is, along with Paseo keeping hidden tabs mounted.
- **Threshold:** keep editors for visible panes plus half a strip width on each side, about one pane per side.

### Evidence

`measure.json`, section `memory`: three fresh runs at 1600×1000, medians, after forced GC (`--js-flags=--expose-gc`, CDP `HeapProfiler.collectGarbage`), with `--enable-precise-memory-info`.

| State | Live editors | `usedJSHeapSize` | DOM nodes (CDP `Nodes`) |
|---|---|---|---|
| 2 panes | 2 | 4.20 MB | 1,673 |
| 8 panes | 8 | 6.09 MB | 9,746 |
| 8 panes, lazy, margin 0.5 strip widths | 4 | 5.13 MB | 4,334 |
| 8 panes, lazy, margin 0 (visible only) | 2 | 4.81 MB | 3,122 |
| 16 panes (separate run) | 16 | 8.08 MB | 20,930 |

- **Per editor:** +0.32 MB heap and +1,346 DOM nodes (2 to 8 panes); +0.28 MB (2 to 16 panes).
- **Creation:** median 4.4 ms, maximum 16.5 ms (the first editor, still cold), over 39 creations.
- **Parking and revival:**
  - 11 parks and 5 revives per run;
  - a revived pane came back at the same first visible line (45 before, 45 after) via `view.scrollSnapshot()`;
  - parking never touches the active pane.

Caveat: `usedJSHeapSize` covers the V8 heap only. The cost of DOM, style and layout is better tracked by node count.

### Recommendation

Lazy editor creation is needed:

- **JS heap does not force it.** Sixteen editors add only about 4 MB.
- **DOM size does.** 1.35k nodes per editor grows to 13–27k nodes on a 10–20 pane trail.
- **Hidden tabs keep their editors.** Paseo keeps up to 3 hidden tabs per pane mounted with `display: none`, so their editors stay live.

Rules:

- An editor is live when its pane is within **0.5 strip widths** of the view (4 live at two columns, about 6 at three), plus the active pane.
- **Hard cap: 8.**
- Park everything when the host node's size becomes 0, which is how a hidden tab shows up (watch it with a `ResizeObserver`).
- A parked pane keeps only its scroll snapshot and the shared `Text`. Reviving costs about 5 ms, which a glide hides.
- Share one `Text` per blob across panes, as the prototype does.

---

## 5. Spike (d): file links

### Answer

Yes. In a plugin **workspace panel**, the host `Markdown` from `@getpaseo/plugin/client/ui` turns `[text](relative/path.go:471)` into a link. Clicking it opens Paseo's built-in file tab for that file with line 471 centred.

Paths resolve against the **workspace directory**, not an agent's working directory. No other plugin API can open a file tab.

### Evidence

**Link forms** (`APP/assistant-file-links/parse.ts:20-23`):

| Form | Example |
|---|---|
| Line fragment | `path#L12`, `path#L12-L20`, `path#L81C5-L83C2` |
| Colon suffix | `path:12`, `path:12:3` (the column is dropped), `path:12-20` |
| Parenthesised | `app.ts(12,4)` |
| `lines` | `path lines 12-20` matches, but whitespace is rejected for links, so it never works |

The file-link audit also reports that bare `path:12` in prose and in inline code is recognised, but `#L` in bare prose is not. Paths that climb above the root with `..` do nothing; absolute paths are allowed.

**Wiring.**

- The host `Markdown` is `children ? <MarkdownRenderer text={children} /> : null` (`APP/plugins/react-native/markdown.tsx:4-5`). It passes no `onLinkPress`, so presses go to the file-link handler supplied through React context.
- The workspace screen provides that context: `AssistantFileLinkResolverProvider` with `workspaceRoot={workspaceDirectory}` and `onOpenWorkspaceFile={openMarkdownPath}` (`APP/screens/workspace/workspace-screen.tsx:3771-3776`).
- Plugin panels add no provider of their own (`APP/plugins/workspace-panels/panel.tsx:120-130`), so they inherit it.
- `openMarkdownPath` acts only while the workspace route is focused (`workspace-screen.tsx:3708-3712`).
- The file tab centres the line: `EditorView.scrollIntoView(from, { y: "center" })` (`APP/file-panels/source/editor/view.web.tsx:125`; read-only view at `APP/file-panels/source/readonly/view.web.tsx:89`).
- The file-link audit confirmed these strings in `WEB17`.

**The SDK surface.** `MarkdownProps` is only `{ children: string }` (`SDK17/client/ui.d.ts:166-168`), with no `onLinkPress`, `workspaceId` or `cwd`.

The file-link audit also reports, from `SDK17/client/contracts.d.ts`, that no `openFile` API exists. The closest calls are:

- `openWorkspace({ workspaceId })`;
- `openPanel(id)`, which opens only the plugin's own panels;
- `openBrowser`, which is Electron-only and HTTP(S)-only.

### Recommendation

- Offer "open in Paseo" as Markdown links of the form `[certificate.go:471](server/internal/tailnetgateway/certificate.go:471)`, relative to the workspace root, rendered in an RN header or row of each pane.
- Do not rely on this in plugin *screens*: they appear to have no provider, so links there would do nothing (UNVERIFIED).
- Ask Paseo for `openFile({ path, line })` in the SDK.

---

## 6. Other threats to the plan's UI approach

1. **CSS scroll snap fights wheel and trackpad input**, as measured in section 1. Plan Risk 1's "Shift plus wheel covers it" does not hold with CSS snapping. JS snapping fixes it under synthetic input; real devices are unverified.
2. **Scroll calls leak out of editors.** Any `scrollIntoView` inside a pane, whether CodeMirror's or the browser's, can move the strip and Paseo's own scrollers. Use the scroll handler, and avoid `Element.scrollIntoView` in widgets.
3. **Paseo's pane focus model** lets Escape, Ctrl/Cmd+F and Space reach the agent pane after button clicks (section 2).
4. **Bundle weight.** About 557 KB (162 KB gzip) goes uncompressed to every client in every catalog response. Native clients also `eval` it, on Hermes, even though they never initialise CodeMirror. Parse cost on phones is unverified. Keep the lazy `require()` boundary, and keep the client entry lean (no Go grammar on native paths).
5. **Hidden and remounted panels.**
   - Hidden tabs stay mounted at `display: none`, where CodeMirror cannot measure.
   - The compact switch remounts the panel.
   - The trail and each pane's scroll position must be restored from `useTabState`.
   - Editors should be parked while hidden (section 4).
6. **Narrow windows.** Half-width panes are unusable under about 700 px, so use one pane per screen. The 430 px screenshots show both.
7. **Remount on theme change.** The markdown-panel example remounts editors on every theme change; use a `Compartment` instead.
8. **The plugin compile pipeline**:
   - CSS cannot be imported.
   - `makeHermesInteropEager` rewrites the text `get: () => from[key]` across the whole bundle (`compiler-build.ts:253-258`). This was harmless for CodeMirror.
   - Identifiers stay unminified. The same code is 557 KB from Paseo's compiler against 403 KB fully minified (the standalone bundle minus its 67 KB of embedded Go), about 38% larger.

**Fallbacks:**

- **Strip input.** If JS snapping still feels wrong on real trackpads, turn snapping off and align panes only through `h`/`l`, the trail bar, Esc and insertion; these already land on pane edges. Keep CSS `mandatory` snapping for touch only.
- **Surface.** If CodeMirror inside a Paseo panel proves unworkable (focus, keys or clipping), keep plan Risk 1's fallback. The same strip, served by `cli serve` over HTTP, opens through Electron's `openBrowser` or a browser tab. The prototype already runs the whole strip with no Paseo and no server.
- **Native.** A reduced reader, as planned.

## Needs an in-app check

1. Mount the strip in a real workspace panel on Electron, the browser client and a compact window. Check that the panel sizes correctly with `flex: 1`, that a theme switch works, and that CodeMirror re-measures after a hidden tab (`display: none`) is shown again.
2. On a real macOS trackpad and a Linux/Windows mouse wheel, tune the JS snapping thresholds and the glide duration. Confirm there is no back-swipe in Electron or in browsers.
3. Test keys with real focus: the plain letters, `?`, Escape and Cmd/Ctrl+F inside CodeMirror. Then click a panel button while an agent is running, and check Escape (`agent.interrupt`), Cmd/Ctrl+F (chat find) and Space.
4. Check hover cards for z-order over Paseo's overlay root, modals and toasts, and near Electron's tab-row drag regions. Try `popover="manual"` as an alternative.
5. Spike (d): click `[x](server/internal/tailnetgateway/certificate.go:471)` in the host `Markdown` inside the plugin panel, with Paseo's "open beside" (chatFiles) setting both on and off.
6. Measure catalog payload and evaluation time with a ~560 KB client bundle on a phone over the relay (Hermes `eval`).
7. Switch to and from compact mode and check that the trail and scroll positions are restored.
8. Check the 0.17.3 **desktop** build: menu accelerators and swipe handling. Only the checkout's desktop source was read.

## UNVERIFIED

- **The React Native `ScrollView` variant** of the strip was not built. The recommendation against it rests on the DOM-level fixes it would need.
- **Real input devices.** All wheel results come from synthetic CDP events, without trackpad phases or momentum.
- **Electron 0.17.3.** No desktop build is installed, so Electron findings come from the checkout's source.
- **CSS `mandatory` snapping on touch screens.**
- **Lines cited from sub-agent reports and not re-read for this document:**
  - the 0.17.3 `stopImmediatePropagation` change;
  - `buildEffectiveBindings` (`keyboard-shortcuts.ts:1228`);
  - the Explorer dock transform (`presentation.tsx:41,132`);
  - the compact subtree swap (`workspace-screen.tsx:3531-3588`);
  - the compact gesture gating (`_layout.tsx:511,563-567`);
  - the panel-container audit's remark on RN-web's `ScrollView` `translateZ(0)`;
  - the file-link audit's prose and inline-code link rules;
  - the absence of an `openFile` API in `SDK17/client/contracts.d.ts`.

  The remaining citations in this document were re-read at the cited lines.

## How to rerun

```sh
cd spikes/strip-web
npm install                 # CodeMirror 6, esbuild 0.25.12 (Paseo's version), playwright-core
npm run build               # dist/index.html (opens from file://), dist/size.json
npm run paseo-compile       # Paseo 0.17.3 compilePlugin on index.client.tsx + CSS probes + eval in Chrome
npm run measure             # screenshots/ + test/results/measure.json
npm run measure:wheel       # test/results/wheel-ticks.json
npm run trace:scroll        # who writes strip.scrollLeft during an insertion, without the scroll handler
```

Open the prototype with these query options:

| Option | Values |
|---|---|
| `cols` | `2`, `1`, `3` or `auto` |
| `lazy` | `1` |
| `lazyMargin` | a number, in strip widths |
| `card` | `body` or `pane` |
| `wrap` | `1` |
| `contain` | `0` (reproduces the scroll bug) |
| `snap` | `mandatory`, `proximity`, `none` or `js` |
| `hover` | delay in ms |

## Addendum, 2026-11-26: the outline stays in view

Feedback after review on a laptop: the outline must travel with the horizontal scroll, it must fold
away whether it floats or is anchored, and the side-trip hint must not squeeze into the space that is
left. This replaces the plan's "the outline is a pane too, so it slides away during a trip".

- **Pinned.** The outline is the strip's first child, with `position: sticky; left: 0`. Panes scroll beneath it.
- **Anchored** from a 900 px panel. It takes its own column: 280 px open, or a 40 px rail when folded. The choice is kept in `localStorage`.
- **Floating** below 900 px. It opens over the panes, with a negative right margin. It closes when a file is picked, on Escape, or when focus moves to a pane. The rail's 40 px is always reserved, so opening it moves no pane.
- **Controls.** The « button, the rail and the key `o` fold and open it. `h` from your place opens it.
- **Pane widths** come from the space right of the outline: one column below 1,080 px of it, two up to 2,100 px, three above. Folding the outline on a laptop panel gives two columns.
- **Snapping** and `reveal` measure pane edges against the outline's edge, so no pane starts beneath it.
- **The hint** is at least one pane wide, and it extends the scroll area.
- **The header** puts its actions on their own toolbar row below a 1,100 px panel (a container query), instead of wrapping them.

Measured at a 1,210 px panel, the reviewer's laptop:

| State | Your place | Hint |
|---|---|---|
| Before, widened to two thirds | 807 px | 123 px, one word per line |
| Outline open | 930 px, one column | 930 px, in the scroll area |
| Outline folded | 585 px, two columns | 585 px |
| Folded, widened to two thirds | 780 px | 585 px, in the scroll area |

On a side trip, the trip pane starts exactly at the outline's edge (`ui.test.ts`, "the outline stays pinned").
