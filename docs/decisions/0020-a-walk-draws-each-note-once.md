# 0020 A walk draws each note once, with all the lines it is about

Status: built, 2026-12-06. Adds to point 2 of decision 0017. Guides: "Having a change explained" in
`docs/mcp.md`.

## Question

The user walked a line of inquiry of eleven stops through a pull request and found the second note
shown twice, and a pane on `verify-image.sh:22` with no note in it. The agent had written eleven
stops, a note each, none overlapping. The panes were at fault. A stop's pane showed a fixed window
of the file's rows, twelve before its first line and forty after, whatever the stop's length; a row
removed by the change counted as one of them. And it drew every note about the file whose last line
fell in that window. So a stop longer than the window lost its own note to the next pane (stop 4,
lines 22 to 66, in a window to 61), and a stop whose note fell just past its window showed its
neighbour's instead (stop 3, its note at 57, in a window to 56, showed stop 2's). It recurs
wherever a walk takes several stops in one file, which is most walks.

## Decision

1. **A pane of a walk shows all of its stops' lines**: from six before the first to six after the
   last, and twenty at the least, so a stop of one line has code around it. A removed line among
   them is shown where it stands. A file outside the change is read over the same lines.
2. **It draws only its own stops' notes** of the line of inquiry walked, and other lines of
   inquiry's notes on its lines. The walk's other stops have panes of their own, so each of its
   notes is drawn once. A pane whose stops have moved, the line of inquiry written again, shows
   none of its notes.
3. **A pane says it is a walk's.** Its target, a place, carries the line of inquiry it was opened
   for (`inquiry`) and the last line its stops are about (`end`). Both are new and optional in the
   canvas record, which stays version 3: a raven that does not know them shows the lines around the
   place, as before. A place opened any other way, from a lookup, is shown as before.
4. **A shared file carries what each pane of a walk shows**: the lines `walkPanes` and `walkLines`
   (`packages/protocol/src/capture.ts`) say, which the page and the engine both use.

## Checked

- `walk.test.ts`, in Chrome: two stops one after the other in one file, the first of 61 lines:
  each pane draws its own note and only that, and the first shows every line of its stop.
- `code.test.ts`: the rows of a range of lines keep the removed lines that touch them.
