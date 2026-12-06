# 0019 Diagrams and syntax colours are worked out by the engine

Status: built, 2026-12-06. Adds to point 4 of decision 0017. Point 6 was asked for by the user. Decision 0021 colours every language raven knows, not three. Guides: "Having a change explained" in
`docs/mcp.md`, "Explaining a change" in the raven skill, "The snapshot" in `docs/records.md`.

## Question

The user asked for Mermaid diagrams in Markdown, drawn by pele (pele.run, MIT): a renderer of
Mermaid's syntax with no dependencies, which draws an SVG as a string, at once, with no page to draw
in. All of pele is 269 KB gzipped (718 KB of script). Drawn in the page, it would take the app's
script from 293 KB gzipped to about 460; five kinds alone took it to 396. The app cannot put it off
until a diagram is shown: Paseo's panel is one module that imports nothing, a shared file is one
HTML file, and `React.lazy` is left out of Redact. The next largest part of the script that is not
the app's own was its syntax colours: three Lezer grammars and their runtime, 59 KB gzipped, which
the engine already carries for outlines.

## Decision

1. **The engine draws every diagram**, with all of pele: every kind Mermaid has. `diagram.draw`
   takes a diagram's source and gives its SVG, or why it was not drawn (pele's message: for one that
   does not parse, its line with a caret under where it went wrong). The page asks for each `mermaid`
   code block in Markdown somebody else wrote (`components/markdown.tsx`): a line of inquiry's
   summary, a pull request's description. Until the answer comes, the block shows as its source.
2. **The engine works out syntax colours.** Wherever it gives the page lines of code, it gives their
   tokens beside them: both sides of a file (`file.get`), lines of any file (`text.read`), a lookup's
   preview and a name's source outside the repository (`nav.lookup`, `nav.precise`), and a
   declaration as a language server prints it. The page draws the tokens it is given, and a line
   without them as plain text. The rules are those the page had: Lezer's grammars for Go, TypeScript
   and JavaScript, names that can be looked up marked, the language's own names not.
3. **Tokens travel small.** `Tokens` is the class names used, once, and for each line its runs as
   numbers in threes: the columns since the run before ended, how long it is, and its class's place
   in the list, doubled, plus one when it is a name that can be looked up. Text between runs is plain.
4. **Every host has both, through the one table** (`core/src/dispatch.ts`): `raven review` and
   `raven serve`, Paseo's panel (its server is the engine, bundled into the plugin with pele), and a
   shared file. A shared file is made with the tokens of every file it carries, and the drawing of
   every diagram in the summaries and the pull request descriptions it carries (found with the same
   Markdown parser the page uses, so the page asks for exactly what was drawn). A diagram that is not
   in it says so.
5. **A diagram draws only shapes and text.** pele is told to draw no image and no link, and the
   options are the engine's, never the diagram's. Markup in a label is Mermaid's: bold and the like
   are kept as SVG text styling, and anything else is dropped, never made an element. The SVG is put
   in the page as pele gives it.
6. **A diagram that cannot be drawn is refused** where it is written: a line of inquiry whose
   summary has one is not written, and the writer is told which (by its place among the summary's
   diagrams) and why, as for a stop that is not there. An agent can check diagrams before that with
   the MCP tool `check_diagram`: several at once, with no review, each answered with its kind and
   size, or why it cannot be drawn. It costs fewer tokens than a refused `add_inquiry`, which sends
   the whole summary and every stop again.
7. **Its colours are the review's**: pele's variables (`--pele-bg`, `--pele-fg` and the rest) are
   set from the theme's tokens on the diagram's element, and the SVG reads them where it is shown, so
   one drawing suits every theme. With no page to measure in, pele measures text with a table of its
   own, which is Arial's widths to within 2%: so a diagram is drawn in Arial, Helvetica or Liberation
   Sans (Arial's widths, on Linux), whatever the page's own font.

## What it costs

- The page's script lost pele (five kinds: 103 KB gzipped) and Lezer (59 KB gzipped). The viewer
  every shared file carries shrank with it; its budget in `share.test.ts` follows it.
- The engine, the release binary and Paseo's plugin carry all of pele: about 720 KB.
- A file's tokens travel with it: about as many bytes again as its text. A shared file carries them.
- A diagram is drawn after the page asks for it, a moment after the Markdown around it.

## Checked

- The engine (`packages/core/test`): tokens of Go and TypeScript, their runs and the names marked;
  a diagram drawn, one that does not parse, and one that is too long.
- `mcp.test.ts`: `add_inquiry` refuses a summary whose second diagram does not parse, naming it,
  and writes nothing; `check_diagram` answers four diagrams at once, a fenced one among them.
- `walk.test.ts`, in Chrome: a flowchart and a pie chart in a summary drawn as SVGs, their labels
  text; a label's `<img onerror>` becomes nothing, and no image, link or handler is in the panel; a
  diagram the engine says cannot be drawn (as one in a pull request's description can be) shown as
  its source, with its message.
- `share.test.ts`: a shared file draws a summary's diagram and colours its code with no engine.
- The code's colours, as `code.test.ts` and the rest check them, unchanged.

## Not tried

- A light host theme, and Paseo's panel.
