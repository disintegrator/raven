# 0017 A line of inquiry opens with a panel, in Markdown

Status: built, 2026-12-05. Changes points 5 and 13 of decision 0014. Point 2 is changed by decision
0018: the panel starts a tree of its own, and no longer hangs from your place. Decision 0019 adds
diagrams to the summary's Markdown, drawn by the engine. Decision 0020 changes point 2: stops
going down one file share a pane, which shows all their lines. Guides: "Having a change
explained" in `docs/mcp.md`, "The canvas" and "The notes" in `docs/records.md`, "Explaining a
change" in the raven skill.

## Question

A line of inquiry showed what it adds up to in the outline: who began it, its summary, its stops,
under its title, in the narrow column beside the files. The user found it far too crammed. The
summary is the answer to their question, and it had the least room on the page. Where does it go,
and how is it written?

## Decision

1. **A panel is a kind of pane** (`inquiry` in the canvas record). It stands on the canvas beside
   the code, as a side trip does, and is laid out, focused, sized, closed and mapped as one.
2. **Every line of inquiry opens with one.** Walking it lays out, from your place: the panel, then
   every stop as a pane on its place, in their order. The first stop is a pane too, after the panel,
   so the lane reads in the order it is written. As before, a first stop in a file of the change
   makes that file your place, so the line hangs from it; one outside the change hangs from where
   you are. The walk goes to the panel, and the view shows it first, at its left edge, with the
   first stop beside it: your place, before it on the lane, is scrolled away, since it is not part
   of the walk (a view too narrow for two shows the panel alone). **Back to the start** on the first
   note comes back to the same view. A stop in the panel's list and **Next stop** lead on.
3. **The panel says what the outline said**: the question, who began it, the summary, the stops
   (each with the first paragraph of its note, to walk to), and the way to remove it. The outline
   keeps a line for each inquiry, its title and how many stops, and nothing more.
4. **The summary is Markdown**, drawn by TanStack Markdown in the review's look, as a pull request's
   description already was (`components/markdown.tsx`, used by both). Raw HTML is shown as text,
   links open in a tab of their own, and images are links: the page fetches nothing for it. This
   changes point 13 of decision 0014 for the summary only. A note stays plain text with `code`: it
   sits among the lines of code, and is short.
5. **An agent's inquiry must have a summary**, since it is what the walk opens on. `notes.put` and
   `add_inquiry` refuse one without. A reviewer's own notes (`notes.add`) have none; their panel
   lists the stops.
6. **The panel is found by the inquiry's id**, which stays when an agent writes it again, so an open
   panel shows what was written last. When the inquiry is gone, the panel says so by its title.
7. **The panel wraps; code does not wrap finely.** The panel's text fits whatever width its pane
   has, down to a phone's, and a code block or table in it scrolls across on its own. A file's code
   keeps room for 64 columns, and a narrower pane scrolls across rather than wrapping every line
   into pieces. Neither needs a breakpoint: both follow from the widths of what is in them.
8. **The canvas record is version 2.** A raven that knows only version 1 refuses a canvas with a
   panel in it and never writes over it; a version 1 canvas is read as it is.

## Checked

- The tools (`mcp.test.ts`): an inquiry without a summary is refused; the tool says the summary is
  Markdown and opens the walk.
- The page (`walk.test.ts`, `notes.test.ts`), in Chrome: the outline lists titles only; walking lays
  out the panel then the stops, the panel first in view with stop 1 beside it; the panel's question,
  author, Markdown summary (`code`, **bold**), stops, and stale stops; from the panel to the stops
  and back; nothing opens twice; an inquiry written again shows anew in its open panel; raw HTML
  stays text; removing it from its panel; a shared copy walks it and cannot remove it; at a phone's
  width, the panel wraps and the code scrolls across.
- The record (`records.test.ts`).

## Not tried

- An agent writing a summary for the panel. The tools were called by tests, not by a model.
- Paseo's panel.

## Not built

- Panels in the middle of a walk: a stop is always a place in the code.
- Markdown in a note.
