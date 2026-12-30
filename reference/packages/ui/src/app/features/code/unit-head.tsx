// The heading of a unit of the change, where the unit begins in the code: what it is, how much of
// it changed, and whether it has been viewed. The unit in focus is marked, and scrolled to. A unit
// that was there before the change has its history, which opens as a side trip from the file.
import * as stylex from '@stylexjs/stylex';
import type { Ref } from 'react';
import type { Segment, ViewedState } from '@raven/protocol';
import { unitKind, unitName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useOpenTrip } from '../trips/open.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { ViewedButton } from './viewed-button.tsx';

export interface UnitHeadProps {
  unit: Segment;
  state: ViewedState | undefined;
  /** The unit in focus: the one the address names. */
  current: boolean;
  /** Given to the unit in focus: what is done when it is drawn. */
  arrive?: Ref<HTMLDivElement>;
  mark: (keys: string[], viewed: boolean) => Promise<unknown>;
}

export function UnitHead({ unit, state, current, arrive, mark }: UnitHeadProps) {
  const kind = unitKind(unit);
  const open = useOpenTrip();
  const base = unit.base;
  return (
    <div ref={arrive} data-unit-head={unit.key} aria-current={current ? 'location' : undefined} {...stylex.props(styles.head, current && styles.current)}>
      {kind ? <Tag>{kind}</Tag> : null}
      <b {...stylex.props(styles.name)}>{unitName(unit)}</b>
      <span {...stylex.props(styles.code, styles.added)}>+{unit.additions}</span>
      {unit.deletions ? <span {...stylex.props(styles.code, styles.removed)}>−{unit.deletions}</span> : null}
      <span {...stylex.props(styles.grow)} />
      {state === 'changed' ? <Tag tone="warn">changed since you viewed it</Tag> : null}
      {base ? (
        <Button
          size="small"
          title="The commits that shaped this before this change"
          aria-label={`History of ${unitName(unit)}`}
          onClick={() => open({ kind: 'history', path: unit.path, start: base[0], end: base[1], name: unitName(unit) }, { root: unit.path, pane: 'home' })}
          style={styles.history}
        >
          History
        </Button>
      ) : null}
      <ViewedButton viewed={state === 'viewed'} label="Mark viewed" onClick={() => mark([unit.key], state !== 'viewed')} />
    </div>
  );
}

const styles = stylex.create({
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    paddingBlock: 5,
    paddingInline: 10,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    backgroundColor: color.surface1,
    fontFamily: font.ui,
    fontSize: font.small,
    lineHeight: 1.45,
    // Scrolled to, it stands under the file's header, which stays at the top of the view.
    scrollMarginTop: 34,
  },
  current: { boxShadow: `inset 3px 0 0 ${color.accentText}` },
  name: { fontFamily: font.mono, fontWeight: 600 },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  added: { color: color.added },
  removed: { color: color.removed },
  grow: { flexGrow: 1 },
  history: { paddingInline: 8 },
});
