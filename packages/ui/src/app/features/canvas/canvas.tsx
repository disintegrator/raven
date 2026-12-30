// The canvas: the outline pinned at its left, and beside it its trees, each from a panel (a file
// opened, or a line of inquiry's panel) with its side trips, laid out on lanes by the tree
// (model/canvas.ts, decision 0018). It scrolls both ways. A name
// clicked in the code of any pane opens a side trip from that pane; the tree touched becomes the
// one you work in, before anything in it acts; so does a commit clicked in the history of the code.
// The keys that move about it are registered here.
import * as stylex from '@stylexjs/stylex';
import { useHotkey, useKeyHold } from '@tanstack/react-hotkeys';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback, type MouseEvent, type ReactNode } from 'react';
import type { PaneTarget } from '@raven/protocol';
import { fromLabel, rootKey, rootName, subtreeOf, type Box, type CanvasRoot } from '../../../model/canvas.ts';
import { label } from '../../../model/trail.ts';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { appHotkeys } from '../../hotkeys.ts';
import { color } from '../../theme/tokens.stylex.ts';
import { Outline } from '../outline/outline.tsx';
import { NoFile, NothingOpen, RootPane } from '../place/place.tsx';
import { TripPane } from '../trips/trip-pane.tsx';
import { useOpenTrip } from '../trips/open.ts';
import { Dock } from './dock.tsx';
import { pane } from './pane.stylex.ts';
import type { CanvasState } from './store.ts';
import { useCanvas, useGoToFile } from './use-canvas.ts';

const route = getRouteApi('/');

export function Canvas() {
  const { canvas, host } = useReviewContext();
  const { change } = useChange();
  const { unit, mode } = route.useSearch();
  const { view, address, file, shown } = useCanvas();
  const { state, roots, layout, place } = view;
  const open = useOpenTrip();
  const go = useGoToFile();

  // The store follows the address: told as the canvas is drawn, and again whenever it says something new.
  const noted = useCallback(
    (el: HTMLElement | null) => {
      if (el) canvas.note({ place: address, file, unit, mode, changeSetId: change.id, shown });
    },
    [canvas, address, file, unit, mode, change.id, shown],
  );

  // h l J K m Enter x X w o Escape.
  const closeFocused = (branch: boolean) => {
    const tree = canvas.treeOf(state.focus);
    if (tree !== place) return;
    canvas.closeTrip(state.focus, branch);
    host.focus({ preventScroll: true });
  };
  useHotkey(appHotkeys['pane.back'], () => canvas.movePane(-1));
  useHotkey(appHotkeys['pane.on'], () => canvas.movePane(1));
  useHotkey(appHotkeys['lane.next'], () => go(canvas.moveLane(1)));
  useHotkey(appHotkeys['lane.previous'], () => go(canvas.moveLane(-1)));
  useHotkey(appHotkeys['map.toggle'], () => canvas.toggleMap());
  useHotkey(appHotkeys['map.leave'], () => canvas.toggleMap(false), { enabled: state.map, ignoreInputs: true });
  // x closes the pane in focus; with Shift, what was opened from it too. Asked of the Shift key
  // itself, not of the letter's case, so that Caps Lock does not close more than was meant.
  useHotkey(appHotkeys['pane.close'], () => closeFocused(false));
  useHotkey(appHotkeys['pane.closeBranch'], () => closeFocused(true));
  useHotkey(appHotkeys['pane.width'], () => canvas.cycleWidth());
  useHotkey(appHotkeys['outline.toggle'], () => canvas.toggleOutline());
  useHotkey(
    appHotkeys['canvas.home'],
    () => {
      if (!layout.dock.anchored && layout.dock.open) canvas.toggleOutline(false);
      else if (state.map) canvas.toggleMap(false);
      else canvas.goHome();
    },
    // Escape in a field, or one a part has taken for itself (a comment being written, find), is not the canvas's.
    { ignoreInputs: true, ignoreDefaultPrevented: true },
  );

  /**
   * A name clicked in the code of a pane: it is looked up, in a side trip from that pane. A commit
   * clicked, in the history lane or where removed code is said to come from: it opens likewise.
   */
  const lookUp = (e: MouseEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    const commit = t.closest<HTMLElement>('[data-sha]');
    const from = commit?.closest<HTMLElement>('[data-pane]');
    if (commit && from) return open({ kind: 'commit', sha: commit.dataset.sha!, label: commit.dataset.commit ?? '' }, { root: from.dataset.tree!, pane: from.dataset.pane! });
    const ident = t.closest<HTMLElement>('[data-name]');
    const pane = ident?.closest<HTMLElement>('[data-pane]');
    if (!ident || !pane || ident.closest('[data-quiet]')) return;
    const tree = pane.dataset.tree!;
    const path = ident.closest<HTMLElement>('[data-path]')?.dataset.path ?? tree;
    const row = ident.closest<HTMLElement>('[data-line]');
    // A removed line has only an old line number; every other line is read at head.
    const side = !row?.dataset.n && row?.dataset.o ? 'old' : 'new';
    const line = Number(row?.dataset.n || row?.dataset.o || 1);
    const { name, col, q } = ident.dataset;
    const target: PaneTarget = { kind: 'symbol', name: name!, path, line, side, ...(col ? { col: Number(col) } : {}), ...(q ? { qualifier: q } : {}) };
    open(target, { root: tree, pane: pane.dataset.pane! });
  };

  /**
   * The tree you touch becomes the one you work in, before anything in it acts, and the pane touched
   * takes the focus. A close button on the map is no touch: closing a tree elsewhere leaves your
   * place where it is.
   */
  const touch = (e: MouseEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    const pane = t.closest<HTMLElement>('[data-pane]');
    if (!pane || t.closest('[data-map-close]')) return;
    const id = pane.dataset.pane!;
    const moved = canvas.goTo(pane.dataset.tree!, 'none');
    if (moved || id !== state.focus) canvas.setFocus(id, { quiet: true });
    go(moved);
  };

  const fit = layout.map;
  const focusedPane = roots.flatMap((r) => r.panes).find((p) => p.id === state.focus);
  /** The panes from your place to the one in focus: the lines between them are marked. */
  const onPath = new Set(focusedPane ? pathTo(roots.find((r) => r.id === place)?.panes ?? [], focusedPane.id) : []);
  return (
    <div ref={canvas.attach} data-canvas="" data-map={state.map ? '' : undefined} onMouseDownCapture={touch} {...stylex.props(styles.strip)}>
      <div {...stylex.props(styles.space)}>
        <Dock dock={layout.dock} height={layout.laneHeight}>
          <Outline />
        </Dock>
        {roots.length ? (
          <div {...stylex.props(styles.sizer(layout.sizer.width, layout.sizer.height))}>
            <div
              ref={noted}
              data-plane=""
              onClick={lookUp}
              {...stylex.props(styles.plane(layout.width, layout.height), fit && styles.scaled(fit.left, fit.top, fit.scale))}
            >
              <svg aria-hidden="true" width={layout.width} height={layout.height} {...stylex.props(styles.links)}>
                {layout.links.map((link) => (
                  <path key={link.to} d={link.d} data-to={link.to} data-on={onPath.has(link.to) ? '' : undefined} {...stylex.props(styles.link, onPath.has(link.to) && styles.linkOn)} />
                ))}
              </svg>
              {layout.ghost ? <Ghost box={layout.ghost} height={layout.laneHeight} hidden={!!fit} /> : null}
              {roots.map((r) => {
                const box = layout.boxes.get(rootKey(r.id))!;
                const here = r.id === place;
                const shared = {
                  focused: here && (state.focus === 'home' || state.focus === 'out'),
                  width: r.width,
                  widths: layout.cols > 1,
                  forks: r.panes.filter((p) => p.from === 'home').length,
                  marked: focusedPane?.from === 'home' && here ? focusedPane.target : undefined,
                  map: fit?.scale,
                  height: layout.laneHeight,
                };
                return (
                  <Span key={rootKey(r.id)} box={box} map={!!fit}>
                    {r.panel ? <TripPane id="home" target={r.panel} tree={r.id} current={here} {...shared} /> : <RootPane path={r.id} current={here} {...shared} />}
                  </Span>
                );
              })}
              {/* In the order they were opened: a pane closed in the middle of a line moves the rest on the plane, not on the page. */}
              {roots.flatMap((r) =>
                byOpening(r.panes).map((p) => (
                  <Span key={p.id} box={layout.boxes.get(p.id)!} map={!!fit}>
                    <TripPane
                      id={p.id}
                      target={p.target}
                      tree={r.id}
                      from={p.from}
                      fromText={fromLabel(r, p)}
                      width={p.width}
                      focused={p.id === state.focus}
                      widths={layout.cols > 1}
                      forks={r.panes.filter((x) => x.from === p.id).length}
                      marked={focusedPane?.from === p.id ? focusedPane.target : undefined}
                      map={fit?.scale}
                      height={layout.laneHeight}
                    />
                  </Span>
                )),
              )}
              {fit && state.hover ? <Doomed state={state} roots={roots} boxes={layout.boxes} height={layout.laneHeight} scale={fit.scale} /> : null}
            </div>
          </div>
        ) : (
          // Nothing open still follows the address: a file or a line of inquiry chosen opens its tree.
          <div ref={noted} {...stylex.props(styles.nothing)}>
            {shown.size ? <NothingOpen /> : <NoFile />}
          </div>
        )}
      </div>
    </div>
  );
}

const opened = (id: string) => Number(/^p(\d+)$/.exec(id)?.[1] ?? 0);
const byOpening = <T extends { id: string }>(panes: readonly T[]) => [...panes].sort((a, b) => opened(a.id) - opened(b.id));

/** From the first pane out of the file down to this one. */
function pathTo(panes: readonly { id: string; from: string }[], id: string): string[] {
  const byId = new Map(panes.map((p) => [p.id, p]));
  const out: string[] = [];
  for (let p = byId.get(id); p; p = byId.get(p.from)) out.unshift(p.id);
  return out;
}

/**
 * A pane's wrapper: as tall as the lanes it spans. The pane sticks to the top of the view inside it,
 * so on every line that grows from a pane, that pane stays in sight on the left. On the map it shows
 * as a band: how far down the lines that grew from its pane reach.
 */
function Span({ box, map, children }: { box: Box; map: boolean; children: ReactNode }) {
  return <div {...stylex.props(styles.span(box.x, box.y, box.w, box.h), map && styles.band)}>{children}</div>;
}

/** Stands where the first side trip from your place will open, as wide as a pane. */
function Ghost({ box, height, hidden }: { box: Box; height: number; hidden: boolean }) {
  return (
    <div aria-hidden="true" data-ghost="" {...stylex.props(styles.span(box.x, box.y, box.w, height), styles.ghost, hidden && styles.unseen)}>
      <div {...stylex.props(styles.hint)}>
        <b>Side trips open here. </b>
        Click any name in the code. Its definition and references open in a pane to the right, and each lookup from there carries the line on. Click a name in an earlier pane to start a new line of
        inquiry on its own lane below. Press m for a map of every line.
      </div>
    </div>
  );
}

/**
 * On the map: what the close button under the pointer would close, marked. A side trip's takes the
 * pane alone, and with Shift held everything opened from it too; Shift pressed or let go changes the
 * marks. A file's takes its whole tree, and the file too unless it is the only one open.
 */
function Doomed({ state, roots, boxes, height, scale }: { state: CanvasState; roots: readonly CanvasRoot[]; boxes: Map<string, Box>; height: number; scale: number }) {
  const branch = useKeyHold('Shift');
  const hover = state.hover!;
  const going: Array<{ key: string; name: string }> = [];
  if (hover.tree) {
    const root = roots.find((r) => r.id === hover.id);
    if (root && (root.panel || roots.filter((x) => !x.panel).length > 1)) going.push({ key: rootKey(root.id), name: rootName(root) });
    for (const p of root?.panes ?? []) going.push({ key: p.id, name: label(p.target) });
  } else {
    const root = roots.find((r) => r.panes.some((p) => p.id === hover.id));
    const panes = root ? (branch ? subtreeOf(root.panes, hover.id) : root.panes.filter((p) => p.id === hover.id)) : [];
    for (const p of panes) going.push({ key: p.id, name: label(p.target) });
  }
  return going.map(({ key, name }) => {
    const b = boxes.get(key);
    return b ? <div key={key} aria-hidden="true" data-doomed={name} {...stylex.props(styles.span(b.x, b.y, b.w, height), styles.doomed(2 / scale))} /> : null;
  });
}

const styles = stylex.create({
  nothing: { display: 'contents' },
  strip: {
    position: 'relative',
    flexGrow: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: 'auto',
    overscrollBehavior: 'contain',
    backgroundColor: color.surface0,
  },
  space: { display: 'flex', alignItems: 'flex-start', minWidth: 'max-content', minHeight: '100%' },
  sizer: (width: number, height: number) => ({ position: 'relative', flexGrow: 0, flexShrink: 0, width, height }),
  plane: (width: number, height: number) => ({
    position: 'absolute',
    left: 0,
    top: 0,
    width,
    height,
    transformOrigin: '0 0',
    backgroundImage: `radial-gradient(circle, color-mix(in srgb, ${color.textFaint} 45%, transparent) 1px, transparent 1.5px)`,
    backgroundSize: '24px 24px',
  }),
  scaled: (left: number, top: number, scale: number) => ({ left, top, transform: `scale(${scale})` }),
  links: { position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' },
  link: { fill: 'none', stroke: color.textFaint, strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' },
  linkOn: { stroke: color.accentText, strokeWidth: 2 },
  span: (x: number, y: number, w: number, h: number) => ({ position: 'absolute', left: x, top: y, width: w, height: h, [pane.width]: `${w}px` }),
  band: { backgroundColor: `color-mix(in srgb, ${color.textFaint} 12%, transparent)` },
  ghost: { display: 'grid', placeItems: 'center start', paddingBlock: 20, paddingInline: 28 },
  unseen: { visibility: 'hidden' },
  hint: {
    maxWidth: '36ch',
    paddingBlock: 14,
    paddingInline: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: color.lineStrong,
    color: color.textMuted,
    lineHeight: 1.55,
  },
  doomed: (width: number) => ({
    zIndex: 8,
    pointerEvents: 'none',
    outlineWidth: width,
    outlineStyle: 'solid',
    outlineColor: color.bad,
    backgroundColor: `color-mix(in srgb, ${color.bad} 24%, transparent)`,
  }),
});
