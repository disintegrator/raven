// A pane on the canvas: a file of the change or a side trip, as a header over a body that scrolls.
// The pane in focus is marked along the top of its header. On the map a pane is a card to click,
// which returns to it at full size, with a button that closes it: a side trip, and with Shift held
// all that grew from it; a file, with its whole tree.
import * as stylex from '@stylexjs/stylex';
import type { MouseEvent, ReactNode } from 'react';
import { closedInWords, closedTreeInWords } from '../../../model/canvas.ts';
import { IconButton } from '../../components/icon-button.tsx';
import { useSay } from '../../components/toast.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { useGoToFile } from './use-canvas.ts';

/** What a side trip's close button does, on the pane and on the map. */
export const CLOSE_HINT = 'Close this pane (x). Hold Shift to close the panes opened from it too (Shift+x)';
const CLOSE_TREE = 'Close this file and its side trips';

export interface PaneFrameProps {
  /** 'home' for the root of a tree (a file of the change, or another panel), else the side trip's id. */
  id: string;
  /** The tree it is in, by its root's id: a file's path, or a panel's id. */
  tree: string;
  /** What the pane is, for those who cannot see it. */
  name: string;
  /** Its label on the map. */
  label: string;
  focused: boolean;
  /** The root of your place: the tree worked in. */
  current?: boolean;
  /** A line of inquiry's panel: bordered in the notes' colour, to stand out from the code. */
  note?: boolean;
  head: ReactNode;
  children: ReactNode;
  /** The map's scale, while the map is shown. */
  map: number | undefined;
  /** A lane's height: the pane is as tall as the view, in a wrapper as tall as the lanes it spans. */
  height: number;
}

export function PaneFrame({ id, tree, name, label, focused, current, note, head, children, map, height }: PaneFrameProps) {
  const trip = id !== 'home';
  return (
    <section
      aria-label={name}
      data-pane={id}
      data-tree={tree}
      {...(trip ? {} : { 'data-root': tree })}
      {...(current ? { 'data-place': tree } : {})}
      data-focus={focused ? '' : undefined}
      {...stylex.props(styles.pane, styles.tall(height), (trip || note) && styles.trip, note && styles.note, map !== undefined && focused && styles.mapFocus(2 / map))}
    >
      <header {...stylex.props(styles.head, focused && (note ? styles.focusedNote : styles.focused))}>{head}</header>
      {children}
      {map !== undefined ? <MapCard id={id} tree={tree} label={label} scale={map} /> : null}
    </section>
  );
}

/** On the map: the pane as a card, and its close button. */
function MapCard({ id, tree, label, scale }: { id: string; tree: string; label: string; scale: number }) {
  const { canvas } = useReviewContext();
  const say = useSay();
  const go = useGoToFile();
  const file = id === 'home';
  const hover = (on: boolean) => canvas.hoverClose(on ? { id: file ? tree : id, tree: file } : undefined);
  const close = (e: MouseEvent) => {
    e.stopPropagation();
    if (file) {
      const { trips, empty, place } = canvas.closeTree(tree);
      say(closedTreeInWords(label, trips, empty));
      go(place);
    } else {
      const { gone, kept } = canvas.closeTrip(id, e.shiftKey);
      say(closedInWords(gone, kept));
    }
  };
  return (
    <div data-card="" onClick={() => canvas.zoomTo(id)} {...stylex.props(styles.card)}>
      <div {...stylex.props(styles.cardLabel, styles.sized(14 / scale))}>{label}</div>
      <IconButton
        data-map-close=""
        title={file ? CLOSE_TREE : CLOSE_HINT}
        aria-label={file ? `Close ${label} and its side trips` : `Close ${label}`}
        onMouseEnter={() => hover(true)}
        onMouseLeave={() => hover(false)}
        onClick={close}
        style={[styles.cardClose, styles.closeSized(scale)]}
      >
        ×
      </IconButton>
    </div>
  );
}

// In a narrow app the controls of a pane's head take a row of their own rather than pass its edge.
const NARROW = '@container (max-width: 600px)';

const styles = stylex.create({
  pane: {
    position: 'sticky',
    top: 0,
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: panel.radius,
    backgroundColor: color.surface1,
  },
  tall: (height: number) => ({ height }),
  trip: { backgroundColor: color.surface0 },
  note: { borderColor: color.note },
  mapFocus: (width: number) => ({ outlineWidth: width, outlineStyle: 'solid', outlineColor: color.accentText }),
  head: {
    display: 'flex',
    flexWrap: { default: 'nowrap', [NARROW]: 'wrap' },
    alignItems: 'center',
    gap: 8,
    flexGrow: 0,
    flexShrink: 0,
    minHeight: 34,
    paddingBlock: 4,
    paddingInline: '12px 8px',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.line,
    backgroundColor: color.surface0,
  },
  focused: { boxShadow: `inset 0 2px 0 ${color.accentText}` },
  focusedNote: { boxShadow: `inset 0 2px 0 ${color.note}` },
  card: {
    position: 'absolute',
    inset: 0,
    zIndex: 6,
    display: 'grid',
    placeItems: 'center',
    cursor: 'zoom-in',
    backgroundColor: {
      default: `color-mix(in srgb, ${color.surface0} 30%, transparent)`,
      ':hover': `color-mix(in srgb, ${color.accentText} 16%, transparent)`,
    },
  },
  cardLabel: {
    maxWidth: '92%',
    paddingBlock: '.35em',
    paddingInline: '.7em',
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    backgroundColor: color.surface0,
    color: color.text,
    fontFamily: font.mono,
    fontWeight: 600,
    lineHeight: 1.3,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  // On the map the label keeps a readable size, whatever the scale.
  sized: (size: number) => ({ fontSize: size }),
  cardClose: {
    position: 'absolute',
    borderStyle: 'solid',
    borderColor: { default: color.lineStrong, ':hover': color.bad },
    color: { default: color.textMuted, ':hover': color.surface0 },
    backgroundColor: { default: color.surface0, ':hover': color.bad },
  },
  closeSized: (scale: number) => ({
    top: 8 / scale,
    right: 8 / scale,
    width: 24 / scale,
    height: 24 / scale,
    borderWidth: 1 / scale,
    borderRadius: 6 / scale,
    fontSize: 16 / scale,
  }),
});
