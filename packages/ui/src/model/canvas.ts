// The canvas as plain data: where the files open on it and their side trips lie, the lines between
// them, the map's scale, where the view comes to rest, and the record it is kept as. Every file
// opened is the root of a tree of side trips; the trees stand one below the other, each line of
// inquiry on a lane of its own (decision 0005). Nothing here measures a page: the view's size comes in.
import type { Canvas, CANVAS_VERSION, PaneTarget } from '@raven/protocol';
import { fileName } from './outline.ts';
import { label, placeOf, WIDTHS, type Pane } from './trail.ts';

/** Each pane has a gutter on its left, where the line from the pane it was opened from arrives. */
export const GUT = 24;
/** No pane is wider than this share of the view, so a tenth of the pane before it stays in sight. */
export const PEEK = 0.1;
/** Lanes, one for each line of inquiry, are a view tall with this gap between them. */
export const LANE_GAP = 24;
/** Where a line leaves and enters a pane: the middle of its header. */
export const LINK_Y = 17;
/** The map never shows the plane larger than this, so it always reads as zoomed out. */
export const MAP_MAX = 0.6;
export const MAP_PAD = 20;
/**
 * The outline sits at the canvas's left and stays there while panes scroll beneath it. From this
 * width it is anchored: it takes its own column, open or folded to a rail. On narrower panels it
 * floats over the panes when open. Either way the rail's width is kept, so opening a floating
 * outline never moves the panes.
 */
export const ANCHOR_AT = 900;
export const OUTLINE_W = 280;
export const RAIL_W = 40;

/** A file open on the canvas, and the side trips of its tree in their order (see Trails). */
export interface CanvasRoot {
  path: string;
  /** Width in half-views: 1 is half, 4/3 two thirds, 2 full. */
  width: number;
  /** The unit in focus in the file, kept while another file is your place. */
  unit?: string;
  panes: readonly Pane[];
}

/** A pane's place on the plane. Its height covers every lane it spans; the pane itself is one lane tall. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  lane: number;
  span: number;
}

export const covers = (b: Box, lane: number) => lane >= b.lane && lane < b.lane + b.span;

/** A root's key among the boxes: roots by their file, side trips by their id. */
export const rootKey = (path: string) => `root:${path}`;

/** How wide the canvas is in its frame, and how tall. */
export interface Frame {
  width: number;
  height: number;
}

/** Where the outline stands. */
export interface Dock {
  /** It takes its own column (a wide panel), rather than floating over the panes. */
  anchored: boolean;
  open: boolean;
  /** How wide it is when open. */
  width: number;
  /** How much of the canvas's left it takes: panes line up against it. */
  inset: number;
}

/** The outline on a panel this wide: anchored, open as the reader left it; floating, open until a file is picked. */
export function dockOf(frameWidth: number, anchoredOpen: boolean, floatOpen: boolean): Dock {
  const anchored = frameWidth >= ANCHOR_AT;
  const open = anchored ? anchoredOpen : floatOpen;
  const width = anchored ? OUTLINE_W : Math.min(320, Math.round(frameWidth * 0.86));
  return { anchored, open, width, inset: anchored && open ? width : RAIL_W };
}

/** The map: the plane scaled to fit, and where it stands in the view. */
export interface MapFit {
  scale: number;
  left: number;
  top: number;
}

export interface Layout {
  dock: Dock;
  /** How many panes of half width fit beside the outline: one, two or three. */
  cols: number;
  /** A lane is as tall as the view. */
  laneHeight: number;
  /** How many lanes all trees take together. */
  lanes: number;
  /** The width the panes have to the right of the outline. */
  viewWidth: number;
  boxes: Map<string, Box>;
  /** A line to each side trip from the pane it hangs from, as an SVG path. */
  links: Array<{ to: string; d: string }>;
  /** Where the first side trip from your place will open, while there is none. */
  ghost: Box | undefined;
  /** The plane at full size. */
  width: number;
  height: number;
  /** What the canvas scrolls over: the plane, or the map with its margins. */
  sizer: { width: number; height: number };
  /** Set while the map is shown. */
  map: MapFit | undefined;
}

/**
 * Lays the canvas out. Pane widths come from the space right of the outline: one column below
 * 1,080 px of it, three from 2,100. Each pane sits a gutter right of the pane it was opened from and
 * spans the lanes of every line that grows from it; a lane is as tall as the view. For the map, the
 * plane is scaled to fit.
 */
export function layoutCanvas(roots: readonly CanvasRoot[], place: string, frame: Frame, dock: Dock, map: boolean): Layout {
  const vh = Math.max(240, frame.height);
  const avail = Math.max(0, frame.width - dock.inset);
  const cols = avail >= 2100 ? 3 : avail >= 1080 ? 2 : 1;
  // A column is a gutter and a pane. No pane fills the view: the pane before it keeps a tenth.
  const unit = Math.max(240, Math.floor(avail / cols));
  const widest = Math.round(avail * (1 - PEEK)) - GUT;
  const widthOf = (k: number) => Math.min(widest, (cols === 1 ? unit : Math.round(unit * k)) - GUT);
  const step = vh + LANE_GAP;
  const tall = (span: number) => span * vh + (span - 1) * LANE_GAP;

  // One tree after another down the canvas. In a tree a pane comes after the pane it was opened
  // from, so its origin is always placed first.
  const boxes = new Map<string, Box>();
  const links: Layout['links'] = [];
  let lanes = 0;
  for (const r of roots) {
    const placed = placeOf(r.panes);
    const span = placed.get('home')!.span;
    const rootBox: Box = { x: GUT, y: lanes * step, w: widthOf(r.width), h: tall(span), lane: lanes, span };
    boxes.set(rootKey(r.path), rootBox);
    // A line from each pane to the pane it was opened from, across the gutter on the pane's own lane.
    // A fork's line also runs down the gutter from the trip before it, so forks hang from one spine.
    const before = new Map<string, Box>();
    for (const p of r.panes) {
      const a = (p.from === 'home' ? rootBox : boxes.get(p.from)) ?? rootBox;
      const at = placed.get(p.id) ?? { lane: 0, span: 1 };
      const b: Box = { x: a.x + a.w + GUT, y: (lanes + at.lane) * step, w: widthOf(p.width), h: tall(at.span), lane: lanes + at.lane, span: at.span };
      boxes.set(p.id, b);
      const prev = before.get(p.from);
      before.set(p.from, b);
      links.push({ to: p.id, d: `M${a.x + a.w} ${b.y + LINK_Y}H${b.x}${prev ? `M${a.x + a.w + GUT / 2} ${prev.y + LINK_Y}V${b.y + LINK_Y}` : ''}` });
    }
    lanes += span;
  }
  lanes = Math.max(1, lanes);

  // With no side trip from your place yet, the hint stands where the first one will open.
  const home = roots.find((r) => r.path === place);
  const homeBox = boxes.get(rootKey(place)) ?? { x: GUT, y: 0, w: widthOf(1), h: vh, lane: 0, span: 1 };
  const ghost: Box | undefined = home && home.panes.length ? undefined : { x: homeBox.x + homeBox.w + GUT, y: homeBox.y, w: widthOf(1), h: vh, lane: homeBox.lane, span: 1 };
  const all = ghost ? [...boxes.values(), ghost] : [...boxes.values()];
  const right = Math.max(0, ...all.map((b) => b.x + b.w));
  const height = tall(lanes);
  const width = Math.max(avail, right);

  // The map shows the whole tree, centred, never larger than MAP_MAX so it always reads as zoomed out.
  if (!map) return { dock, cols, laneHeight: vh, lanes, viewWidth: avail, boxes, links, ghost, width, height, sizer: { width, height }, map: undefined };
  const fit = right + GUT;
  const scale = Math.max(0.05, Math.min(MAP_MAX, (avail - 2 * MAP_PAD) / fit, (vh - 2 * MAP_PAD) / height));
  const mapW = Math.max(avail, fit * scale + 2 * MAP_PAD);
  const mapH = Math.max(vh, height * scale + 2 * MAP_PAD);
  return {
    dock, cols, laneHeight: vh, lanes, viewWidth: avail, boxes, links, ghost, width, height,
    sizer: { width: mapW, height: mapH },
    map: { scale, left: Math.round((mapW - fit * scale) / 2), top: Math.round((mapH - height * scale) / 2) },
  };
}

/** How far the view moves down for each lane. */
export const laneStep = (layout: Layout) => layout.laneHeight + LANE_GAP;

/**
 * Where the view rests on a pane: its right edge at the view's edge. That leaves the pane it was
 * opened from in view on its left: all of it where two fit, a tenth of it where one does.
 */
export const restOf = (b: Box, viewWidth: number) => Math.max(0, b.x + b.w - viewWidth);

/** Where the view is: scrolled this far across and down, on this lane. */
export interface ViewAt {
  x: number;
  y: number;
  lane: number;
}

/**
 * Where the view goes to bring a pane into it. A pane that spans the lane in view is already on it;
 * otherwise the view goes to the pane's own lane. Sideways, the view moves only when the pane is not
 * wholly in sight ('rest' moves it regardless).
 */
export function revealOf(b: Box, layout: Layout, at: ViewAt, rest: boolean): ViewAt {
  const lane = covers(b, at.lane) ? at.lane : b.lane;
  let x = at.x;
  if (rest || b.x < x || b.x + b.w > x + layout.viewWidth) x = restOf(b, layout.viewWidth);
  return { x, y: lane * laneStep(layout), lane };
}

/**
 * Where the view settles when a scroll ends: on the nearest lane, and on it at a pane's rest
 * position: the next one in the direction of travel for a short move (from `from`, where it last
 * rested), the nearest otherwise. A lane is a view tall, so it changes only on a deliberate scroll.
 * `paneWidth` is the width of the pane in focus: a move under half of it is a short one.
 */
export function snapOf(layout: Layout, at: { x: number; y: number }, from: { x: number; y: number }, paneWidth: number): ViewAt {
  const step = laneStep(layout);
  const lane = Math.max(0, Math.min(layout.lanes - 1, Math.round(at.y / step)));
  // Every pane that spans the lane is on it.
  const lefts = [...new Set([...layout.boxes.values()].filter((b) => covers(b, lane)).map((b) => restOf(b, layout.viewWidth)))].sort((a, b) => a - b);
  const travel = at.x - from.x;
  let x = lefts.reduce((best, e) => (Math.abs(e - at.x) < Math.abs(best - at.x) ? e : best), lefts[0] ?? 0);
  if (Math.abs(travel) > 8 && Math.abs(travel) < paneWidth / 2) {
    x = travel > 0 ? (lefts.find((e) => e >= at.x - 1) ?? lefts.at(-1) ?? 0) : ([...lefts].reverse().find((e) => e <= at.x + 1) ?? 0);
  }
  return { x, y: lane * step, lane };
}

/** J and K: the box on that lane nearest the one given, by its left edge. The first of equals wins. */
export function nearestOn(layout: Layout, lane: number, from: Box): string | undefined {
  let best: string | undefined;
  for (const [key, b] of layout.boxes) {
    if (!covers(b, lane)) continue;
    if (!best || Math.abs(b.x - from.x) < Math.abs(layout.boxes.get(best)!.x - from.x)) best = key;
  }
  return best;
}

/** Is enough of this pane in sight, across, for the trail bar to show it as seen? */
export function inSight(b: Box, x: number, viewWidth: number): boolean {
  const seen = Math.min(b.x + b.w, x + viewWidth) - Math.max(b.x, x);
  return seen > Math.min(b.w, viewWidth) * 0.5;
}

/** The trail bar: the tree whose root spans the lane in view, and its panes on that lane, left to right. */
export function journeyOf(roots: readonly CanvasRoot[], layout: Layout, lane: number, place: string): { root: CanvasRoot; line: Pane[] } | undefined {
  const root = roots.find((r) => { const b = layout.boxes.get(rootKey(r.path)); return !!b && covers(b, lane); }) ?? roots.find((r) => r.path === place);
  if (!root) return undefined;
  const on = (p: Pane) => { const b = layout.boxes.get(p.id); return !!b && covers(b, lane); };
  return { root, line: root.panes.filter(on).sort((p, q) => layout.boxes.get(p.id)!.x - layout.boxes.get(q.id)!.x) };
}

/** How many lines of inquiry there are in a tree: one for each pane nothing was opened from. */
export function linesOf(panes: readonly Pane[]): number {
  const parents = new Set(panes.map((p) => p.from));
  return panes.filter((p) => !parents.has(p.id)).length;
}

/** "3 lines of inquiry in 2 files". */
export function tallyOf(roots: readonly CanvasRoot[]): string {
  const lines = roots.reduce((n, r) => n + linesOf(r.panes), 0);
  return `${lines} line${lines === 1 ? '' : 's'} of inquiry${roots.length > 1 ? ` in ${roots.length} files` : ''}`;
}

/** "from decide": the pane a side trip hangs from, by name; from its file when it hangs from the file. */
export function fromLabel(root: CanvasRoot, p: Pane): string {
  const from = root.panes.find((x) => x.id === p.from);
  return `from ${from ? label(from.target) : fileName(root.path)}`;
}

/** The pane, and everything opened from it, oldest first. */
export function subtreeOf(panes: readonly Pane[], id: string): Pane[] {
  const within = new Set([id]);
  return panes.filter((p) => (p.id === id || within.has(p.from)) && within.add(p.id));
}

/** What a close on the map says it did: `n` panes went, and `kept` panes opened from the one closed stayed. */
export function closedInWords(n: number, kept: number): string {
  if (n > 1) return `Closed ${n} panes: that line of inquiry, from there on.`;
  if (kept) return `Closed 1 pane. The ${kept === 1 ? 'pane' : `${kept} panes`} opened from it ${kept === 1 ? 'stays' : 'stay'}: hold Shift to close ${kept === 1 ? 'that' : 'those'} too.`;
  return 'Closed 1 pane.';
}

/** What closing a file's tree on the map says: the file went with its `n` side trips, or stays as the last one open. */
export function closedTreeInWords(path: string, n: number, last: boolean): string {
  const trips = `${n} side trip${n === 1 ? '' : 's'}`;
  if (!last) return `Closed ${fileName(path)}${n ? ` and its ${trips}` : ''}.`;
  return n ? `Closed ${trips}. ${fileName(path)} stays: it is your place.` : `${fileName(path)} stays: it is your place.`;
}

/** The widths a pane can have, in half-views: how the choice reads, and how much of the view it is. */
export const SIZES: ReadonlyArray<{ width: number; short: string; much: string }> = [
  { width: WIDTHS[0], short: '1/2', much: 'half the view' },
  { width: WIDTHS[1], short: '2/3', much: 'two thirds of the view' },
  { width: WIDTHS[2], short: '1/1', much: 'the whole view' },
];
export const sameSize = (a: number, b: number) => Math.abs(a - b) < 0.01;
/** w: the next of the three widths, round from the widest to the narrowest. */
export const nextWidth = (now: number) => SIZES[(SIZES.findIndex((s) => sameSize(s.width, now)) + 1) % SIZES.length]!.width;

/**
 * The roots once `path` is your place, as a file opened from the outline makes them. A file already
 * open is returned to, as it was. Otherwise the file starts a new tree below the others, so an
 * exploration under way stays where it is; a root nothing was opened from has no exploration to
 * keep, and the file takes it over, so walking the files leaves no trail. Files no longer shown in
 * the change are left out, with their side trips.
 */
export function rootsWith(roots: readonly CanvasRoot[], was: string, path: string, shown?: ReadonlySet<string>): CanvasRoot[] {
  const kept = shown ? roots.filter((r) => shown.has(r.path)) : [...roots];
  if (!path || kept.some((r) => r.path === path)) return kept;
  const at = kept.findIndex((r) => r.path === was);
  if (at >= 0 && !kept[at]!.panes.length) return kept.map((r, i) => (i === at ? { path, width: r.width, panes: r.panes } : r));
  return [...kept, { path, width: 1, panes: [] }];
}

/** The canvas as a record (raven.canvas): what is saved with the review, and what a shared review carries. */
export function canvasRecord(roots: readonly CanvasRoot[], at: { place: string; unit?: string; focus: string; mode: Canvas['mode'] }): Canvas {
  const open = roots.filter((r) => r.path);
  return {
    format: 'raven.canvas',
    // Written out, so the page carries none of the protocol's code; checked against it by type.
    version: 2 satisfies typeof CANVAS_VERSION,
    mode: at.mode,
    ...(at.place ? { place: at.place } : {}),
    focus: at.focus === 'out' ? 'home' : at.focus,
    roots: open.map((r) => {
      const unit = r.path === at.place ? at.unit : r.unit;
      return { path: r.path, width: r.width, ...(unit ? { unit } : {}) };
    }),
    panes: open.flatMap((r) => r.panes.map((p) => ({ id: p.id, root: r.path, target: p.target, from: p.from, width: p.width, ...(p.section ? { section: p.section } : {}) }))),
  };
}

/** What can be put back of a record: the files still shown in the change, each with its side trips, and the place and focus. */
export function fromRecord(doc: Canvas, shown: ReadonlySet<string>): { roots: CanvasRoot[]; place: string | undefined; focus: string } {
  const roots: CanvasRoot[] = doc.roots
    .filter((r) => shown.has(r.path))
    .map((r) => ({
      path: r.path,
      width: r.width,
      ...(r.unit ? { unit: r.unit } : {}),
      panes: doc.panes.filter((p) => p.root === r.path).map((p) => ({ id: p.id, target: p.target, from: p.from, width: p.width, ...(p.section ? { section: p.section } : {}) })),
    }));
  const place = roots.find((r) => r.path === doc.place)?.path ?? roots[0]?.path;
  const home = roots.find((r) => r.path === place);
  return { roots, place, focus: doc.focus !== 'home' && home?.panes.some((p) => p.id === doc.focus) ? doc.focus : 'home' };
}

/** What a side trip's header calls what it shows. */
export const KIND_WORD: Record<PaneTarget['kind'], string> = { symbol: 'name', place: 'place', history: 'history', commit: 'commit', inquiry: 'inquiry' };
