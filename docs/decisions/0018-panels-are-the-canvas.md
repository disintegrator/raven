# 0018 Panels are what the canvas is made of

Status: built, 2026-12-05. Changes "Files are roots" in decision 0005, and point 2 of decision
0017. Point 5 is changed by decision 0023: any tree closes, the last file's too. Guides: "The canvas" in `docs/records.md`, "Having a change explained" in `docs/mcp.md`.

## Question

Every tree on the canvas starts from a file of the change (0005). So a line of inquiry, which opens
with its panel (0017), hangs from whatever file is your place: the walk then scrolls that file out
of sight, and its first stop can show twice, in your place and in its own pane. The user's ask: the
canvas is a composition of panels, and a panel is the primitive. A file clicked in the outline starts
a lane of its diff; a line of inquiry starts a lane of its own, with its panel first.

## Decision

1. **Any panel can start a tree.** A tree's first pane, its root, is a panel like any other: a file
   of the change (its diff, as your place shows it now) or a line of inquiry's panel. Side trips hang
   from a root as they do now, whatever kind it is. Nothing in the layout, the lines between panes,
   the map, the keys or closing asks what kind a root is.
2. **Where a tree comes from.** A file clicked in the outline starts a diff tree, as now: a file
   already open is returned to, and one nothing was opened from is taken over by the next file, so
   walking the files leaves no trail. Walking a line of inquiry starts its own tree, with the panel
   at the left and each stop after it in their order; walking it again returns to that tree. A new
   one goes just below the tree you were in, or last when that is not
   known (a link or a reload that names it). A file never takes over an inquiry's tree, nor an
   inquiry a file's.
3. **Your place is the tree you work in**, whatever its root. The address says which: `tree`, when
   it is set, names a panel's tree by its id; otherwise `file` names a file's. The outline still marks
   the file `file` names, and `inquiry` still says which line of inquiry is walked (a note of the
   reviewer's own goes on it). A file or a unit chosen in the outline clears `tree`. A pane touched, the
   trail bar, `J` and `K` move your place to another tree of either kind. Escape, and **Back to my
   place**, go to the root of the tree you are in.
4. **The walk no longer moves your file.** The first stop is not opened in your place first: it is
   a pane on the inquiry's tree like every other stop, and shows once. The view rests with the panel
   at its left edge and the first stop beside it, which is now simply where a tree starts.
5. **Closing.** An inquiry's tree closes whole: with the panel's close button, on the map, or with
   **Close side trips** while it is your place. Your place then goes back to the file the outline
   marks. **Remove it from this review** on the panel removes the inquiry and closes its tree. The
   last file's tree keeps its file, as before.
6. **The canvas record is version 3.** Every root has an id. A file's root is written as before,
   `{ path, width, unit? }`, and its id is its path. Any other panel's is `{ id, panel, width }`:
   `panel` is a pane's target, and the id is made from it and begins with a slash, as no path in a
   repository does (`/inquiry/<its id>`), so the two are never taken for each other. A pane names its
   tree by its root's id, and `place` is a root's id. So a version 1 or 2 canvas is a version 3 one
   as it is. A raven that knows only version 2 refuses a version 3 canvas and never writes over it.
   Choosing it so kept every file's tree, and every record already kept, as it was.

## What stays

- The layout of a tree (lanes, spans, the peek, forks), and the lines between panes.
- A file's root is the file as your place shows it today: its units, its view (Focus, Diff or File),
  its comments, and the outline marking it.
- Side trips open from any pane, an inquiry's panel included.

## Decided with the user (2026-12-05)

- A line of inquiry's tree goes just below the tree you were in, and last when that is not known.
- Other panels can be roots (a name, a commit, a file outside the change): the record and the
  canvas take any pane target as a root, and nothing opens one yet.

## Checked

- The model (`packages/ui/test/canvas.test.ts`): where a panel's tree goes, that neither kind takes
  over the other, a panel's tree staying when files leave the change, and the record kept and put
  back with one, from its id alone too.
- The page (`walk.test.ts`, `notes.test.ts`), in Chrome: walking starts the inquiry's tree below the
  file, the panel at the view's left edge with stop 1 beside it and the file out of view; the file
  stays in the address and in the outline; Escape goes to the panel; walked again, nothing opens
  twice; a second inquiry goes just below the tree it was walked from; a reload puts the trees and
  your place back; **Close side trips** and **Remove it from this review** close the tree and return
  you to the file.
- `canvas.test.ts`: a version 4 canvas is refused and never written over.

## Not tried

- Paseo's panel, and a shared copy with an inquiry's tree in it.
