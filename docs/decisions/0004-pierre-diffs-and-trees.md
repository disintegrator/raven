# 0004 Pierre's diffs and trees as the code surface

Status: proposed for M2, 2026-11-26. Prompted by the user; evaluated against Paseo 0.17.3.

## Question

Should the review app render code with [`@pierre/diffs`](https://github.com/pierrecomputer/pierre/tree/main/packages/diffs)
and its Files view with [`@pierre/trees`](https://github.com/pierrecomputer/pierre/tree/main/packages/trees),
instead of the hand-rolled row renderer and Lezer highlighting it uses today?

## Fit

Both are Apache-2.0 and need no React: React and react-dom are optional peers. That matters because
Paseo plugins cannot use react-dom.

- `@pierre/diffs` 1.7.2: vanilla `FileDiff.render({ oldFile, newFile | fileDiff, containerWrapper })` in shadow DOM.
  - Highlighting comes from Shiki's JavaScript regex engine; WebAssembly is optional.
  - It covers what the app hand-rolls today: folded unchanged regions, wrapped lines (`overflow: 'wrap'`, rule 3 of 0001), line annotations rendered through slots (comment threads), a gutter "+" that selects line ranges (the comment composer), custom fonts, and light and dark themes.
  - `onTokenClick` reports `{ tokenText, lineNumber, lineCharStart, lineCharEnd, side }`. That is the exact position an LSP request needs (M2), which the current Lezer-based name detection cannot give.
- `@pierre/trees` 1.0.0: vanilla `FileTree`, path-first, in shadow DOM, themed with CSS variables.
  - It offers search, folding of empty directories, a git-status lane and a row-decoration lane (for +/− counts and viewed state), plus `scrollToPath`. It fits the Files view.
  - The Outline view stays ours, because declarations are not paths.

## Measurements

All sizes are client bundles from Paseo 0.17.3's own `compileDirectoryPlugin`. Scripts are in
`spikes/m0e-pierre/`.

| Variant | Size | Gzipped |
|---|---|---|
| Today's plugin client bundle | 248 KB | 83 KB |
| `@pierre/trees` alone | 407 KB | 86 KB |
| `@pierre/diffs` as published | 11,448 KB | 2,093 KB |
| `diffs` + `trees`, prebuilt slim (below) | 2,109 KB | 371 KB |

- **Why `diffs` is heavy as published.** Paseo's compiler bundles each entry into one CJS string and inlines every lazy `import()`. That pulls in all 243 Shiki grammars, the Oniguruma WebAssembly engine, every Shiki theme and the alternative Highlights backend.
- **The slim build.** It is prebuilt with our own esbuild and five aliases:
  - `shiki/langs` becomes a list of 16 grammars (Go, TS, TSX, JS, JSX, SQL, YAML, JSON, Markdown, shell, TOML, protobuf, CSS, HTML, Dockerfile, Makefile);
  - `shiki/wasm` and `shiki/engine/oniguruma` are stubbed;
  - Shiki's theme collection is cut to GitHub light and dark, Paseo's default syntax palette;
  - the Highlights backend is stubbed.

  Paseo's compiler then passes the prebuilt file through unchanged. Its largest parts are the 16 grammars (1,005 KB), Pierre's own theme (329 KB), `diffs` (289 KB) and `trees` (232 KB).
- **Rendering a real diff.** gram#8377's `netingress/attestation.go` (+179/−21, 376 rows) rendered from the slim bundle in headless Chrome in 12 ms, with highlighting complete 205 ms later on the main thread and no worker.
  - Clicking `gatewayHost` reported line 171, characters 28 to 39, side `additions`.
  - Unchanged runs folded as "14 unmodified lines".

## Decision

Adopt both in M2, with the code surface replacing the CodeMirror plan of 0001. A read-only review needs
no editor, and Pierre also has an edit mode if that ever changes.

1. **Own the client bundle.** The UI package builds a slim `dist/` bundle with the aliases above, and the
   plugin requires that file, so Paseo never sees Shiki's lazy imports.
2. **Render from git's patch,** through `parsePatchFiles`, not from an old and new file pair. Pierre
   diffs pairs with jsdiff, and alignment can differ from git's (see `git/patch.ts`: -U0 and -U3 already
   disagree on one file of #8377). Review units, comments and progress are anchored to git's lines, so
   the rendering must be too.
3. **Wire the existing pieces:**
   - `onTokenClick` opens side trips with exact positions;
   - line annotations carry comments, and the gutter "+" starts one;
   - folded regions replace our gaps;
   - Paseo's probed code font and size feed Pierre's font options (see the font fix, commit 9b5949c).
4. **Use `FileTree` for the Files view,** with +/− and viewed state in the decoration lane.
5. **Keep the rules of 0001:** hover cards on `document.body`, JavaScript snapping, and keys on the panel root.

## Still to check (in M2, inside Paseo)

- Rendering inside the eval'd plugin bundle, theme switching, and `paseo plugin reload`. The vanilla classes avoid registering custom elements, which would fail on reload.
- Performance on a 972-line new file and on a very large generated file with folded context.
- Whether to load the Pierre bundle lazily on web through an RPC, so phones keep a bundle of about 250 KB.
- Whether 16 grammars is the right set, and Pierre's own theme (329 KB) can be cut further.
