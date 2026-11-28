// The history lane beside a line: which commit last changed it, named where the commit changes from
// the line above, its age in the colour of the lane's edge, and the commit to open when it is
// clicked. The lanes of a file are given to its lines through LaneContext, so that when the history
// arrives, or the lines shown change, only the lanes are drawn again and not the lines (line.tsx).
// A click on a lane is heard by the canvas, which opens the commit from the pane (data-sha).
import * as stylex from '@stylexjs/stylex';
import { createContext, memo, useContext } from 'react';
import type { LaneCell } from '../../../model/history.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { lane } from './lane.stylex.ts';

/** The lanes of the file's lines, by their number at the merge base. None while there is no history to show. */
export const LaneContext = createContext<ReadonlyMap<number, LaneCell> | undefined>(undefined);

export const Lane = memo(function Lane({ old }: { old: number | undefined }) {
  const cells = useContext(LaneContext);
  const cell = old === undefined ? undefined : cells?.get(old);
  if (!cell) return <span data-lane="" {...EMPTY} />;
  return (
    <span data-lane="" data-sha={cell.sha} data-commit={cell.name} title={cell.title} {...AGED[cell.age]}>
      {cell.text}
    </span>
  );
});

const styles = stylex.create({
  empty: { overflow: 'hidden' },
  // As wide as the lane, and no wider: where the code shows no history the lane is none, and its
  // commits stay where they were, so that showing them again draws no lane anew.
  lane: {
    overflow: 'hidden',
    paddingLeft: `min(4px, ${lane.width})`,
    paddingRight: `min(6px, ${lane.width})`,
    borderRightWidth: `min(2px, ${lane.width})`,
    borderRightStyle: 'solid',
    borderRightColor: 'transparent',
    color: color.textFaint,
    fontFamily: font.mono,
    fontSize: 10.5,
    lineHeight: font.codeLine,
    whiteSpace: 'nowrap',
    userSelect: 'none',
  },
  known: {
    cursor: 'pointer',
    backgroundColor: { default: null, ':hover': color.surface2 },
    color: { default: color.textFaint, ':hover': color.accentText },
  },
  a1: { borderRightColor: `color-mix(in srgb, ${color.accentText} 95%, transparent)`, color: { default: color.textMuted, ':hover': color.accentText } },
  a2: { borderRightColor: `color-mix(in srgb, ${color.accentText} 55%, transparent)` },
  a3: { borderRightColor: `color-mix(in srgb, ${color.accentText} 28%, transparent)` },
  a4: { borderRightColor: `color-mix(in srgb, ${color.textFaint} 40%, transparent)` },
});

const EMPTY = stylex.props(styles.empty);
const AGED = {
  1: stylex.props(styles.lane, styles.known, styles.a1),
  2: stylex.props(styles.lane, styles.known, styles.a2),
  3: stylex.props(styles.lane, styles.known, styles.a3),
  4: stylex.props(styles.lane, styles.known, styles.a4),
};
