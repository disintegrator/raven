# 0005 The review canvas (experiment)

Status: experiment on the git branch `canvas`, 2026-11-26. Not merged. `main` keeps the strip of 0001.

## Question

Side trips were one line of panes. A trip opened from an earlier pane was inserted beside that pane
and pushed the rest to the right, so the line read as one path when it was several. The reviewer's
view: each branch is a line of inquiry, so the surface should be a tree on a canvas, not a strip.

## What the branch builds

A structured canvas. The tree decides where every pane goes; nothing is arranged by hand.

- **The tree.** A pane remembers the pane it was opened from. The first trip from a pane continues
  its line of inquiry. Each later trip from the same pane is a fork: a new line.
- **Lanes.** Each line of inquiry has its own lane, a row as tall as the view. A fork takes the next
  lane below everything that grew from the earlier trips, so a line and its forks stay together.
- **Columns.** A pane sits one gutter (24 px) right of the pane it was opened from. Both trips from
  one pane therefore start at the same place, one below the other.
- **Lines.** A line joins each pane to its origin: straight across the gutter along a lane, down the
  gutter to a new lane. The lines from your place to the focused pane are marked.
- **The map.** `m`, or the Map button, scales the whole plane to fit the view (never above 60%).
  Panes are live miniatures with labels that keep a readable size. A click on a pane returns to it at
  full size.
- **Moving.** `h` goes back to the pane this one was opened from; `l` goes on along the line; `J` and
  `K` go to the nearest pane on the lane below or above. Escape returns to your place.
- **Closing.** `x` closes a pane and everything opened from it: that line, from there on.
- **The trail bar** shows the line the focused pane is on, from your place to the line's end, and how
  many lines of inquiry exist.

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

Measured at a 1,512 px window: wheel over code leaves the canvas at (0, 0), also past the end of the
file; 200 px of wheel on a pane header springs back; 600 px settles on the next lane. The browser test
"side trips form a tree on the canvas" in `packages/cli/test/ui.test.ts` holds the tree, the wheel
rules and the map.

## What to judge while trying it

1. Does a fork landing on a lane below, out of sight of its origin, read as "a new line of inquiry",
   or does it lose the context of where it came from?
2. Is the map the way to move between lines, or are `J` and `K` enough?
3. Lanes are a full view tall. Would shorter lanes, with two lines visible at once, be better on a
   large screen?
4. Closing a pane closes its whole subtree. Is that what `x` should do?
5. The same name reached from two lines is still one pane (the first one). Should each line get its own?

## Walking it back

The experiment touches `packages/ui` only (`model/trail.ts`, `dom/app.ts`, `dom/style.ts`) and its
tests. To return to the strip: `git switch main`, then `paseo plugin reload paseo-review`.

## Sources

- Bragdon et al., "Code Bubbles: A Working Set-Based Interface for Code Understanding and Maintenance", CHI 2010.
- Henley and Fleming, "The Patchworks Code Editor: Toward Faster Navigation with Less Code Arranging and Fewer Navigation Mistakes", CHI 2014.
- DeLine et al., "Debugger Canvas: Industrial Experience with the Code Bubbles Paradigm", Microsoft Research.
