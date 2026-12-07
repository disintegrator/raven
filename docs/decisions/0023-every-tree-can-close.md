# 0023 Every tree can be closed, down to none

Status: built, 2026-12-07. Changes point 5 of decision 0018. Asked for by the user.

## Question

The last file's tree could not be closed: "it is your place". So before sharing a line of inquiry,
the user could not take away the file they had been in, and it went to their colleague beside the
inquiry they meant to share. They asked to prune the canvas as they need, down to an empty view.

## Decision

1. **Any tree closes**, from the map, a panel's close button, or Remove it from this review: the
   last file's tree as well as any other.
2. **Your place moves on** when it was the tree closed: to the tree of the file the outline marks,
   when it is open; else to the tree above it (below, for the first). A file's tree is no longer
   opened again for it: what you closed stays closed.
3. **With every tree closed, nothing is open.** The canvas says so, and that a file or a line of
   inquiry chosen in the outline opens again. The address says it with `tree=/`, an id no panel
   and no file has; the record keeps `place` as `/` with no roots, so a reload, and a shared copy,
   open on nothing too.
4. **Close side trips** still keeps a file's tree, its file with it: it closes what was opened from
   the file, not the file.

## Checked

- `canvas.test.ts` (`packages/ui/test`): a canvas with no tree kept, and put back so.
- `canvas.test.ts`, in Chrome: the last file's tree closes from the map, and nothing is open, through
  a reload; a file chosen in the outline opens again.
- `walk.test.ts`, in Chrome: the file's tree closed beside a line of inquiry's leaves the inquiry as
  your place, through a reload; closing that too leaves nothing.
