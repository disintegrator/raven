// A panel on the canvas, other than a file's diff: a side trip, or the root of a tree of its own (a
// line of inquiry's panel, decision 0018). What it shows, where it hangs from, how wide it is, and its
// close button: a side trip's takes the pane alone, and with Shift held what was opened from it too;
// a root's takes its whole tree. Drawn again only when what its header says changes: the canvas moves
// its wrapper, not the pane.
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
import { useGoToFile } from '../canvas/use-canvas.ts';
import { WidthChoice } from '../canvas/width-choice.tsx';
import { CommitBody } from './commit-body.tsx';
import { HistoryBody } from './history-body.tsx';
import { InquiryBody } from './inquiry-body.tsx';
import { PlaceBody } from './place-body.tsx';
import { SymbolBody } from './symbol.tsx';

export interface TripPaneProps {
  /** The side trip's id, or 'home' for the root of a tree. */
  id: string;
  target: PaneTarget;
  /** The tree it is in, by its root's id. */
  tree: string;
  /** The pane it hangs from, and how that reads: "from decide". A root hangs from nothing. */
  from?: string;
  fromText?: string;
  /** A root: the tree in it is your place. */
  current?: boolean;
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

export const TripPane = memo(function TripPane({ id, target, tree, from, fromText, current, width, focused, widths, forks, marked, map, height }: TripPaneProps) {
  const { canvas, host } = useReviewContext();
  const go = useGoToFile();
  const root = id === 'home';
  const name = label(target) || KIND_WORD[target.kind];
  const mark = useMarkNames(marked);
  const close = (branch: boolean) => {
    if (root) go(canvas.closeTree(tree).place);
    else canvas.closeTrip(id, branch);
    // The button pressed is gone, and the focus with it: the review takes it back, so the keys go on working.
    host.focus({ preventScroll: true });
  };
  return (
    <PaneFrame
      id={id}
      tree={tree}
      name={root ? `${KIND_WORD[target.kind]}: ${name}` : `Side trip: ${name}`}
      label={name}
      focused={focused}
      current={root && current}
      note={target.kind === 'inquiry'}
      map={map}
      height={height}
      head={
        <>
          <Tag>{KIND_WORD[target.kind]}</Tag>
          <span title={name} data-title="" {...stylex.props(styles.title)}>
            {name}
          </span>
          {from ? (
            <Button look="link" title="Show the pane this was opened from" aria-label={`${name} ${fromText}`} data-from="" onClick={() => canvas.setFocus(from)} style={styles.from}>
              {fromText}
            </Button>
          ) : null}
          <Forks n={forks} of={name} />
          <span {...stylex.props(styles.grow)} />
          {widths ? <WidthChoice of={name} width={width} onChoose={(w) => canvas.setWidth(id, w)} /> : null}
          <IconButton title={root ? CLOSE_TREE_HINT : CLOSE_HINT} aria-label={`Close ${name}`} data-close="" onClick={(e) => close(e.shiftKey)}>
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

const CLOSE_TREE_HINT = 'Close this, and every pane opened from it';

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

const NARROW = '@container (max-width: 600px)';

const styles = stylex.create({
  // Where the head may wrap, its name asks for little room, and takes what is left.
  title: {
    flexGrow: { default: 0, [NARROW]: 1 },
    flexBasis: { default: 'auto', [NARROW]: 48 },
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
    fontSize: font.small,
    textOverflow: 'ellipsis',
  },
  grow: { flexGrow: { default: 1, [NARROW]: 0 } },
  body: {
    position: 'relative',
    flexGrow: 1,
    minHeight: 0,
    overflow: 'auto',
    overscrollBehaviorY: 'contain',
  },
});
