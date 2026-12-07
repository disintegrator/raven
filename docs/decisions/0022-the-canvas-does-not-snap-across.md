# 0022 The canvas does not snap across

Status: built, 2026-12-07. Changes point 2 of decision 0001 across; down, it holds. Asked for by the
user.

## Question

When a scroll ended, the canvas glided across to a pane's rest: to the next one in the direction of
travel for a move under half a pane, and to the nearest otherwise. The user found it hard to get
it to stop where they meant, and did not want it enforced.

## Decision

1. **Across, the view stays where the scroll left it.** Nothing pulls it to a pane's edge.
2. **Down, it still settles on the nearest lane** once the wheel has been still for 160 ms, as
   before: lanes are rows, the trail bar follows the lane in view, and a view between two lanes
   shows neither whole.
3. **Gliding to a pane is kept** where something asks for it: a pane that opens or takes the focus,
   H and L, Next stop, the trail bar's chips.

## Checked

- `canvas.test.ts` (`packages/ui/test`): a scroll across stays where it stopped; one down settles on
  the nearest lane, never past the last.
