# 0005 The review canvas

Status: accepted, 2026-11-26. It was built as an experiment on the git branch `canvas`, tried by the
reviewer through three rounds of feedback, and merged to `main` (commits dc5ad19, 571d4b9, 2a2f193).
It replaces the strip of panes of 0001. Decision 0018 changes "Files are roots": a tree may start
from any panel, a line of inquiry's for one.

## Question

Side trips were one line of panes. A trip opened from an earlier pane was inserted beside that pane
and pushed the rest to the right, so the line read as one path when it was several. The reviewer's
view: each branch is a line of inquiry, so the surface should be a tree on a canvas, not a strip.

## What was built

A structured canvas. The tree decides where every pane goes; nothing is arranged by hand.

- **Files are roots.** Every file opened from the outline is the root of its own tree, and all trees
  stay on the canvas, one below the other. A file already open is returned to, as it was. A root
  nothing was opened from has no exploration to keep, so the next file takes it over: walking the
  files with `j` and `k` leaves no trail of roots. Your place is the root of the tree you work in;
  the outline and the saved position follow it.
- **The tree.** A pane remembers the pane it was opened from. The first trip from a pane continues
  its line of inquiry. Each later trip from the same pane is a fork: a new line.
- **Lanes.** Each line of inquiry has its own lane, a row as tall as the view. A fork takes the next
  lane below everything that grew from the earlier trips, so a line and its forks stay together.
- **Spans.** A pane spans every lane that grows from it, and stays in view on each of them (a sticky
  pane in a wrapper as tall as its lanes). So each lane, read from the left, is one whole line of
  inquiry from your place to its end, and the pane left of any pane is the one it was opened from.
- **Columns.** A pane sits one gutter (24 px) right of the pane it was opened from. Both trips from
  one pane therefore start at the same place, one below the other.
- **The peek.** The view rests with a pane's right edge at its own right edge, and no pane is wider
  than 90% of the view less a gutter. So the pane it was opened from stays in sight: all of it where
  two panes fit, a tenth of the view where one does.
- **Lines.** A line joins each pane to its origin across the gutter on the pane's own lane. A fork's
  line also runs down the gutter from the trip before it, so forks hang from one spine. The lines
  from your place to the focused pane are marked.
- **The map.** `m`, or the Map button, scales the whole plane to fit the view (never above 60%).
  Panes are live miniatures with labels that keep a readable size, and each wrapper shows as a band:
  how far down the lines that grew from its pane reach. A click on a pane returns to it at full size.
  A pane's close button marks what would go while hovered, then closes it: the pane alone, and with
  Shift held the whole sub-branch (see Closing). A root's close button closes its whole tree, and
  the file with it unless it is the last one open. Closing something elsewhere on the map does not
  move your place.
- **Moving.** `h` goes back to the pane this one was opened from; `l` goes on along the lane in
  view; `J` and `K` go to the lane below or above, where a pane that spans both keeps the focus.
  Escape returns to your place.
- **Closing.** `x`, or a close button, closes one pane. What was opened from it stays: those panes
  hang from the pane it was opened from, in its place, so each line keeps its lane and comes one
  step in, and the first of them takes the focus. With Shift held (`Shift+x`, or Shift and the
  button) everything opened from it closes too: that line from there on, the panes to its right.
- **The trail bar** shows the lane in view, from your place to the line's end, and how many lines of
  inquiry exist.

## How the earlier concerns are handled

The case against reading code on a free canvas was pane size, scrolling on two axes, and time spent
arranging (Code Bubbles against Patchworks; see the sources below).

| Concern | On this canvas |
|---|---|
| Panes must stay readable | Full-size panes, one lane per view. The map is for orientation, not reading. |
| Two-axis scrolling fights code scrolling | Pane bodies keep vertical wheel input (`overscroll-behavior-y: contain`), even at the end of a file. The canvas moves vertically from pane headers, gutters, the keys and the map. |
| Small accidental moves | Snapping settles on the nearest lane. A lane is a view tall, so only a deliberate scroll changes it. Sideways snapping is as in 0001, against the outline's edge. |
| Arranging | None. Layout is a function of the tree (`Trails.place`). |
| Panes moving | Opening a fork moves the lanes below it down by one. Panes on other lanes keep their column. |
| Losing the origin on a fork | The origin spans the fork's lane, so it is the pane on the fork's left. |

Measured at a 1,512 px window: wheel over code leaves the canvas at (0, 0), also past the end of the
file; 200 px of wheel on a pane header springs back; 600 px settles on the next lane. The browser test
"side trips form a tree on the canvas" in `packages/cli/test/ui.test.ts` holds the tree, the wheel
rules and the map.

## Feedback so far (2026-11-26)

1. A fork landed a lane below and a column right of its origin, out of its sight. Asked for: about a
   tenth of the previous pane kept in view, for continuity. Answered with spans and the peek above.
   A peek alone could not do it: the origin was diagonal to the fork.
2. Lanes a full view tall: "looking great". Kept.
3. `x` closing the whole subtree: yes. Asked for: closing a sub-branch from the map. Added.
4. A file clicked in the outline replaced the canvas with that file's own tree, which read as the
   exploration being thrown away (it was kept, but out of sight). Expected: a new tree root. Files
   are now roots on one canvas, as above.
5. 2026-11-27, changing point 3: a close should take one pane, and take the panes to its right only
   with Shift held. Built so: a pane closed on its own hands what was opened from it to the pane
   before it. The button's hint and the map's marks say which of the two a click will do.

## Still to judge

1. Is the map the way to move between lines, or are `J` and `K` enough?
4. Trees stack with the same gap as lanes. Should a new file's tree stand further apart?
5. "Close side trips" closes the current file's trips only; other trees close from the map. Enough?
2. The same name reached from two lines is still one pane (the first one). Should each line get its own?
3. A scroll started from script is left alone until it arrives (`goal` in `app.ts`): a glide ended
   early by a new pane is reported by the browser as a finished scroll, which once snapped the view to
   the wrong lane. Watch for snapping that feels late after a keyboard move.

## Walking it back

The canvas touches `packages/ui` only (`model/trail.ts`, `dom/app.ts`, `dom/style.ts`), its tests
and the plugin's overview. The strip is the tree at commit 69c7a3e. To return to it, revert the
three commits above; the outline fix in 2a2f193 (focus after a click in the outline) is worth
keeping, so re-apply that part.

## Sources

- Bragdon et al., "Code Bubbles: A Working Set-Based Interface for Code Understanding and Maintenance", CHI 2010.
- Henley and Fleming, "The Patchworks Code Editor: Toward Faster Navigation with Less Code Arranging and Fewer Navigation Mistakes", CHI 2014.
- DeLine et al., "Debugger Canvas: Industrial Experience with the Code Bubbles Paradigm", Microsoft Research.
