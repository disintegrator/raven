// A side trip on the canvas: what it shows, where it hangs from, how wide it is, and its close
// button, which takes the pane alone, and with Shift held what was opened from it too. Drawn again
// only when what its header says changes: the canvas moves its wrapper, not the pane.
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';
import type { PaneTarget } from '@raven/protocol';
import { KIND_WORD } from '../../../model/canvas.ts';
import { label } from '../../../model/trail.ts';
import { Button } from '../../components/button.tsx';
import { IconButton } from '../../components/icon-button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { Forks } from '../canvas/forks.tsx';
import { useMarkNames } from '../canvas/marked.ts';
import { CLOSE_HINT, PaneFrame } from '../canvas/pane-frame.tsx';
import { WidthChoice } from '../canvas/width-choice.tsx';
import { CommitBody } from './commit-body.tsx';
import { HistoryBody } from './history-body.tsx';
import { InquiryBody } from './inquiry-body.tsx';
import { PlaceBody } from './place-body.tsx';
import { SymbolBody } from './symbol.tsx';

export interface TripPaneProps {
  id: string;
  target: PaneTarget;
  /** The file whose tree it is in. */
  tree: string;
  /** The pane it hangs from, and how that reads: "from decide". */
  from: string;
  fromText: string;
  width: number;
  focused: boolean;
  /** More than one pane beside the outline: a pane's width is a choice. */
  widths: boolean;
  /** How many lines of inquiry start here. */
  forks: number;
  /** What the pane in focus shows, when it was opened from this one. */
  marked: PaneTarget | undefined;
  map: number | undefined;
  /** A lane's height. */
  height: number;
}

export const TripPane = memo(function TripPane({ id, target, tree, from, fromText, width, focused, widths, forks, marked, map, height }: TripPaneProps) {
  const { canvas, host } = useReviewContext();
  const name = label(target);
  const mark = useMarkNames(marked);
  const close = (branch: boolean) => {
    canvas.closeTrip(id, branch);
    // The button pressed is gone, and the focus with it: the review takes it back, so the keys go on working.
    host.focus({ preventScroll: true });
  };
  return (
    <PaneFrame
      id={id}
      tree={tree}
      name={`Side trip: ${name}`}
      label={name}
      focused={focused}
      note={target.kind === 'inquiry'}
      map={map}
      height={height}
      head={
        <>
          <Tag>{KIND_WORD[target.kind]}</Tag>
          <span title={name} data-title="" {...stylex.props(styles.title)}>
            {name}
          </span>
          <Button look="link" title="Show the pane this was opened from" aria-label={`${name} ${fromText}`} data-from="" onClick={() => canvas.setFocus(from)} style={styles.from}>
            {fromText}
          </Button>
          <Forks n={forks} of={name} />
          <span {...stylex.props(styles.grow)} />
          {widths ? <WidthChoice of={name} width={width} onChoose={(w) => canvas.setWidth(id, w)} /> : null}
          <IconButton title={CLOSE_HINT} aria-label={`Close ${name}`} data-close="" onClick={(e) => close(e.shiftKey)}>
            ×
          </IconButton>
        </>
      }
    >
      <div ref={mark} data-scroller="" {...stylex.props(styles.body)}>
        <TripBody id={id} target={target} tree={tree} marked={marked} />
      </div>
    </PaneFrame>
  );
});

function TripBody({ id, target, tree, marked }: { id: string; target: PaneTarget; tree: string; marked: PaneTarget | undefined }) {
  const from = { origin: { root: tree, pane: id }, marked };
  switch (target.kind) {
    case 'symbol':
      return <SymbolBody target={target} from={from} />;
    case 'place':
      return <PlaceBody target={target} />;
    case 'history':
      return <HistoryBody target={target} />;
    case 'commit':
      return <CommitBody target={target} />;
    case 'inquiry':
      return <InquiryBody target={target} />;
  }
}

const styles = stylex.create({
  title: {
    minWidth: 0,
    overflow: 'hidden',
    fontFamily: font.mono,
    fontSize: font.codeSize,
    fontWeight: 600,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  from: {
    flexShrink: 1,
    minWidth: 40,
    overflow: 'hidden',
    color: color.textMuted,
    fontSize: 12,
    textOverflow: 'ellipsis',
  },
  grow: { flexGrow: 1 },
  body: {
    position: 'relative',
    flexGrow: 1,
    minHeight: 0,
    overflow: 'auto',
    overscrollBehaviorY: 'contain',
  },
});
