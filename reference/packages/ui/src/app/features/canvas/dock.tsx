// Where the outline stands on the canvas: pinned at its left while the panes scroll beneath it. On
// a wide panel it takes its own column, open or folded to a rail (o), and the browser remembers
// which. On a narrow one it floats over the panes when open, and closes once a file is picked. The
// rail's width is kept either way, so a floating outline opened moves no pane.
import * as stylex from '@stylexjs/stylex';
import { useSyncExternalStore, type ReactNode } from 'react';
import { RAIL_W, type Dock as DockAt } from '../../../model/canvas.ts';
import { IconButton } from '../../components/icon-button.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, font } from '../../theme/tokens.stylex.ts';

export function Dock({ dock, height, children }: { dock: DockAt; height: number; children: ReactNode }) {
  const { canvas } = useReviewContext();
  const floating = !dock.anchored && dock.open;
  return (
    <div data-dock={dock.anchored ? 'anchored' : 'floating'} data-open={dock.open ? '' : undefined} {...stylex.props(styles.dock, styles.sized(dock.open ? dock.width : RAIL_W, height), floating && styles.floating(RAIL_W - dock.width))}>
      <div hidden={!dock.open} {...stylex.props(styles.outline)}>
        {children}
      </div>
      {dock.open ? null : (
        <div data-rail="" onClick={() => canvas.toggleOutline(true)} {...stylex.props(styles.rail)}>
          <IconButton title="Show the outline (o)" aria-label="Show the outline" style={styles.railButton}>
            »
          </IconButton>
          <span {...stylex.props(styles.railLabel)}>Outline</span>
        </div>
      )}
      <Shadow />
    </div>
  );
}

/** Once the panes have scrolled under the outline, a shadow along its edge says so. */
function Shadow() {
  const { canvas } = useReviewContext();
  const scrolled = useSyncExternalStore(canvas.subscribePosition, () => canvas.getPosition().x > 0);
  return scrolled ? <div aria-hidden="true" {...stylex.props(styles.shadow)} /> : null;
}

/** In the outline's header: folds it away to a rail. */
export function FoldButton() {
  const { canvas } = useReviewContext();
  return (
    <IconButton title="Hide the outline (o)" aria-label="Hide the outline" onClick={() => canvas.toggleOutline(false)}>
      «
    </IconButton>
  );
}

const styles = stylex.create({
  dock: {
    position: 'sticky',
    left: 0,
    top: 0,
    zIndex: 7,
    display: 'flex',
    flexGrow: 0,
    flexShrink: 0,
    minWidth: 0,
    borderRightWidth: 1,
    borderRightStyle: 'solid',
    borderRightColor: color.line,
    backgroundColor: color.surface1,
  },
  sized: (width: number, height: number) => ({ flexBasis: width, width, height }),
  floating: (margin: number) => ({ marginRight: margin, boxShadow: color.shadow }),
  outline: { display: 'flex', flexGrow: 1, minWidth: 0, minHeight: 0 },
  rail: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    height: '100%',
    paddingTop: 8,
    cursor: 'pointer',
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
  },
  railButton: { width: 26, height: 26, fontSize: 15 },
  railLabel: { writingMode: 'vertical-rl', color: color.textFaint, fontSize: font.small },
  shadow: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    boxShadow: '6px 0 14px -10px rgba(0,0,0,.6)',
  },
});
