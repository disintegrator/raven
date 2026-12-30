// The trail bar, under the header once there is a side trip or a second file. It starts with how many
// lines there are, a menu of the map, the way back to your place and the way to close the side trips;
// then the line of inquiry in view, from its root (a file, or a line of inquiry's panel) to the
// line's end, each pane a way back to it. The menu comes first, so a long line cannot push it away.
import * as stylex from '@stylexjs/stylex';
import { useSyncExternalStore } from 'react';
import { inSight, journeyOf, rootKey, rootName, tallyOf, type Layout } from '../../../model/canvas.ts';
import { label, type Pane } from '../../../model/trail.ts';
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuItemIndicator, MenuTrigger } from '@ui-sdk/react/menu';
import { Button, buttonStyles } from '../../components/button.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, control, font } from '../../theme/tokens.stylex.ts';
import { useCanvas, useGoToFile } from './use-canvas.ts';

export function Journey() {
  const { canvas } = useReviewContext();
  const { view } = useCanvas();
  const { state, roots, layout, place } = view;
  const go = useGoToFile();
  const trips = roots.reduce((n, r) => n + r.panes.length, 0);
  const at = journeyOf(roots, layout, state.lane, place);
  if ((!trips && roots.length < 2) || !at) return null;
  const owner = at.root.id;
  /** A pane of the line in view: its tree becomes the one you work in, and the pane takes the focus. */
  const to = (id: string) => {
    const moved = canvas.goTo(owner, 'none');
    if (state.map) canvas.zoomTo(id);
    else canvas.setFocus(id);
    go(moved);
  };
  return (
    <div role="group" aria-label="This line of inquiry" data-journey="" {...stylex.props(styles.bar)}>
      <Menu>
        <MenuTrigger title="The map, the way back to your place, and closing side trips" {...stylex.props(buttonStyles('outline', 'small'), styles.trigger)}>
          <span data-tally="">{tallyOf(roots)}</span>
          <span aria-hidden="true" {...stylex.props(styles.caret)}>
            ▾
          </span>
        </MenuTrigger>
        <MenuContent sideOffset={4} align="start" {...stylex.props(styles.list)}>
          <MenuCheckboxItem value="map" checked={state.map} closeOnSelect onCheckedChange={(on) => canvas.toggleMap(on)} {...stylex.props(styles.item)}>
            <MenuItemIndicator keepMounted {...stylex.props(styles.check)}>
              ✓
            </MenuItemIndicator>
            <span {...stylex.props(styles.text)}>Map</span>
            <kbd {...stylex.props(styles.key)}>M</kbd>
          </MenuCheckboxItem>
          <MenuItem value="home" onSelect={() => canvas.goHome()} {...stylex.props(styles.item)}>
            <span {...stylex.props(styles.check)} />
            <span {...stylex.props(styles.text)}>Back to my place</span>
            <kbd {...stylex.props(styles.key)}>Esc</kbd>
          </MenuItem>
          <MenuItem
            value="close"
            title={at.root.panel && owner === place ? 'Close this line of inquiry, its panel and its stops' : 'Close the side trips of this file. Close other trees from the map.'}
            onSelect={() => go(canvas.closeAll())}
            {...stylex.props(styles.item)}
          >
            <span {...stylex.props(styles.check)} />
            <span {...stylex.props(styles.text)}>Close side trips</span>
          </MenuItem>
        </MenuContent>
      </Menu>
      <span {...stylex.props(styles.label)}>This line</span>
      <Chips owner={owner} name={rootName(at.root)} line={at.line} layout={layout} focus={owner === place ? state.focus : ''} map={state.map} onGo={to} />
    </div>
  );
}

/** The line's root, then every pane on it, left to right. Those in sight are lit, the one in focus outlined. */
function Chips({ owner, name, line, layout, focus, map, onGo }: { owner: string; name: string; line: Pane[]; layout: Layout; focus: string; map: boolean; onGo: (id: string) => void }) {
  const { canvas } = useReviewContext();
  const x = useSyncExternalStore(canvas.subscribePosition, () => canvas.getPosition().x);
  const chip = (id: string, key: string, text: string, home: boolean) => {
    const b = layout.boxes.get(key);
    const seen = map || (!!b && inSight(b, x, layout.viewWidth));
    const current = id === 'home' ? focus === 'home' || focus === 'out' : id === focus;
    return (
      <Button
        key={key}
        look="link"
        title={text}
        data-chip={key}
        data-seen={seen ? '' : undefined}
        aria-current={current ? 'location' : undefined}
        onClick={() => onGo(id)}
        style={[styles.chip, home && styles.home, seen && styles.seen, current && styles.current]}
      >
        {text}
      </Button>
    );
  };
  return (
    <>
      {chip('home', rootKey(owner), name, true)}
      {line.flatMap((p) => [
        <span key={`${p.id}›`} aria-hidden="true" {...stylex.props(styles.sep)}>
          ›
        </span>,
        chip(p.id, p.id, label(p.target), false),
      ])}
    </>
  );
}

const styles = stylex.create({
  bar: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginTop: 7,
    overflowX: 'auto',
    whiteSpace: 'nowrap',
    fontSize: font.small,
  },
  label: { flexGrow: 0, flexShrink: 0, color: color.textMuted },
  trigger: { flexGrow: 0, flexShrink: 0, gap: 6, marginRight: 6 },
  caret: { color: color.textMuted, fontSize: 10 },
  list: {
    minWidth: 220,
    margin: 0,
    paddingBlock: 4,
    paddingInline: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: control.radius,
    backgroundColor: color.surface0,
    color: color.text,
    fontSize: font.small,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    paddingBlock: 5,
    paddingInline: 10,
    cursor: 'default',
    outlineStyle: 'none',
    backgroundColor: { default: 'transparent', '[data-highlighted]': color.surface2 },
  },
  check: { width: 12, flexShrink: 0, color: { default: 'transparent', '[data-checked]': color.accentText } },
  text: { flexGrow: 1 },
  key: { color: color.textFaint, fontFamily: font.ui, fontSize: font.tiny },
  sep: { flexGrow: 0, flexShrink: 0, color: color.textFaint },
  chip: {
    display: 'inline-block',
    maxWidth: 240,
    height: control.smallHeight,
    paddingInline: 9,
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: 11,
    color: color.textMuted,
    fontFamily: font.mono,
    fontSize: font.label,
    lineHeight: `calc(${control.smallHeight} - 2px)`,
    textDecorationLine: 'none',
    textOverflow: 'ellipsis',
  },
  home: { fontFamily: font.ui, fontSize: font.small },
  seen: { backgroundColor: color.surface2, color: color.text },
  current: { borderColor: color.accentText },
});
