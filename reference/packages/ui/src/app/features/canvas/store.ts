// The canvas, kept outside React: its trees (each from a file's diff or another panel) and the
// side trips of each, the pane in focus, the map, the lane in view, and the size of the view they are laid out in. Parts read it
// with useSyncExternalStore (useCanvas). It is kept with the review as its canvas record, saved a
// moment after it changes; the record is read once, when the review opens, and a page that could
// not read it keeps its canvas to itself rather than save over it.
//
// Which tree is your place is the address's (`tree` for a panel's, else `file`): links and reloads
// rely on it. The store is
// told what the address says (note) and follows it; until it has, a part draws what it will make of
// it (view), so nothing waits on the store to catch up.
//
// The view's scrolling is the store's too, as plain DOM: settling on a lane in JavaScript when a
// scroll ends, not with CSS (decisions 0001 and 0022), and gliding to a pane when it opens or takes the focus.
import { flushSync } from 'react-dom';
import type { Canvas, PaneTarget } from '@raven/protocol';
import type { ReviewClient } from '../../../client.ts';
import {
  canvasRecord, dockOf, fromRecord, laneStep, layoutCanvas, nearestOn, nextWidth, NO_TREE, panelRootId, revealOf, rootKey, rootsWith, snapOf, subtreeOf, type CanvasRoot, type Frame, type Layout,
} from '../../../model/canvas.ts';
import { Trails, type Pane } from '../../../model/trail.ts';

const OUTLINE_PREF = 'raven.outline';
/** A scroll started from here is let run this long before input from the reviewer may end it. */
const GLIDE_MS = 1500;
/** The wheel must have been still this long before the view snaps. */
const WHEEL_IDLE_MS = 160;
const SAVE_MS = 400;

function readOutlinePref(): boolean {
  try {
    return localStorage.getItem(OUTLINE_PREF) !== 'closed';
  } catch {
    return true;
  }
}
function writeOutlinePref(open: boolean) {
  try {
    localStorage.setItem(OUTLINE_PREF, open ? 'open' : 'closed');
  } catch {
    // No storage here: the choice lasts this session.
  }
}

export interface CanvasState {
  /** The trees on the canvas, top to bottom, each by its root. As kept, before the address is followed. */
  roots: readonly CanvasRoot[];
  /** The tree the store last knew as your place, by its root's id. */
  place: string;
  /** The pane in focus: 'home' for the root of your place, 'out' for the outline, or a side trip's id. */
  focus: string;
  /** The map: the whole canvas scaled to fit, to see every line of inquiry at once. */
  map: boolean;
  /** The lane in view: the line of inquiry the trail bar shows. */
  lane: number;
  frame: Frame;
  /** The anchored outline: open, or folded to a rail. The browser remembers it. */
  outlineOpen: boolean;
  /** The floating outline, on a narrow panel: open over the panes until a file is picked. */
  floatOpen: boolean;
  /** On the map: the close button the pointer is on, and whether it is a file's. */
  hover: { id: string; tree: boolean } | undefined;
  /** A tree the canvas has made your place, which the address is still to follow. */
  heading: string | undefined;
}

/** What the address says, as the store last heard it. */
export interface Noted {
  /** The tree that is your place, by its root's id. */
  place: string;
  /** The file the outline marks, and the unit in focus in it. */
  file: string;
  unit: string | undefined;
  mode: Canvas['mode'];
  changeSetId: string;
  /** The files the change shows. */
  shown: ReadonlySet<string>;
}

/** What the canvas looks like with the address followed: its trees, and where each pane lies. */
export interface CanvasView {
  state: CanvasState;
  place: string;
  roots: readonly CanvasRoot[];
  layout: Layout;
}

/** The pane a side trip is opened from: a tree (by its root's id), and 'home' for its root or a side trip's id. */
export type Origin = { root: string; pane: string };

type Listener = () => void;

export class CanvasStore {
  private readonly trails = new Trails();
  private state: CanvasState;
  private listeners = new Set<Listener>();
  private noted: Noted | undefined;
  /** 'unread' until the kept canvas has been read: an empty page must not be saved over what was kept. */
  private status: 'unread' | 'read' | 'refused' = 'unread';
  /** The file the kept canvas had the outline mark, for an address that names none. */
  kept: string | undefined;
  /** The panel's tree the kept canvas had as your place, for an address that names neither it nor a file. */
  keptTree: string | undefined;
  /** The unit last in focus in each open file. */
  private readonly units = new Map<string, string>();
  /** How the view goes to your place once the address has followed the canvas there. */
  private arrival: 'rest' | 'smooth' | 'none' = 'rest';
  /** The record as last saved, to tell when it has changed. */
  private saved = '';
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Files that show every line for now, whatever the address says: a folded run was opened in them, or find went into one. Not saved. */
  private readonly unfolded = new Set<string>();
  isUnfolded = (path: string) => this.unfolded.has(path);
  setUnfolded(path: string, on: boolean) {
    if (on) this.unfolded.add(path);
    else this.unfolded.delete(path);
  }
  /** In a copy: the panes its reader has just asked for, which go again, with the reason, if they cannot be shown. */
  readonly asked = new Set<string>();

  // The view, as plain DOM.
  private strip: HTMLElement | undefined;
  private detach: (() => void) | undefined;
  private position = { x: 0, y: 0 };
  private positionListeners = new Set<Listener>();
  /**
   * Where a scroll started from here is heading. Opening a pane while another glide is under way ends
   * that glide early, and the browser reports it as a finished scroll: until this one arrives, such a
   * report must not snap the view or change the lane. Input from the reviewer cancels it.
   */
  private goal: { x: number; y: number; until: number } | undefined;
  private lastWheel = 0;
  private snapTimer: ReturnType<typeof setTimeout> | undefined;
  private framePending = 0;

  private readonly client: ReviewClient;

  constructor(client: ReviewClient) {
    this.client = client;
    this.state = { roots: [], place: '', focus: 'home', map: false, lane: 0, frame: { width: 0, height: 0 }, outlineOpen: readOutlinePref(), floatOpen: false, hover: undefined, heading: undefined };
  }

  // ---------------------------------------------------------------- reading it, for React

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = () => this.state;
  subscribePosition = (listener: Listener) => {
    this.positionListeners.add(listener);
    return () => this.positionListeners.delete(listener);
  };
  getPosition = () => this.position;

  private memo: { state: CanvasState; place: string; shown: ReadonlySet<string> | undefined; view: CanvasView } | undefined;
  /**
   * The canvas once `address` is your place: what the store will make of the address when it is
   * told. A file the canvas has gone to itself comes first: the address is on its way there.
   */
  view(state: CanvasState = this.state, address: string = this.noted?.place ?? state.place, shown: ReadonlySet<string> | undefined = this.noted?.shown): CanvasView {
    const place = state.heading ?? address;
    const m = this.memo;
    if (m && m.state === state && m.place === place && m.shown === shown) return m.view;
    const roots = rootsWith(state.roots, state.place, place, shown);
    const dock = dockOf(state.frame.width, state.outlineOpen, state.floatOpen);
    const view = { state, place, roots, layout: layoutCanvas(roots, place, state.frame, dock, state.map) };
    this.memo = { state, place, shown, view };
    return view;
  }

  /** Builds the state again from the trails, with what changed, and tells every part. */
  private emit(change: Partial<CanvasState> = {}) {
    const roots = (change.roots ?? this.state.roots).map((r) => ({ ...r, panes: this.trails.get(r.id).map((p) => ({ ...p })) }));
    this.state = { ...this.state, ...change, roots };
    for (const l of this.listeners) l();
    this.scheduleSave();
  }
  /** Makes a change and draws it before going on: what comes next scrolls to where it now is. */
  private commit(change: () => Partial<CanvasState> | void) {
    flushSync(() => this.emit(change() ?? {}));
  }

  // ---------------------------------------------------------------- the record

  /** Puts the canvas back from its record: every panel's tree, and the files the change still shows, each with its side trips. */
  restore(doc: Canvas, shown: ReadonlySet<string>) {
    if (this.status !== 'unread') return;
    this.status = 'read';
    const { roots, place, file, focus } = fromRecord(doc, shown);
    for (const r of roots) {
      this.trails.restore(r.id, [...r.panes]);
      if (r.unit) this.units.set(r.id, r.unit);
    }
    this.kept = file;
    this.keptTree = place && place !== file ? place : undefined;
    this.emit({ roots: roots.map((r) => ({ id: r.id, ...(r.panel ? { panel: r.panel } : {}), width: r.width, panes: [] })), place: place ?? '', focus });
  }
  /** What is kept could not be read (it may be from a newer raven): this page keeps its canvas to itself. */
  refuse() {
    if (this.status === 'unread') this.status = 'refused';
  }
  get unread() {
    return this.status === 'unread';
  }

  private record(): Canvas | undefined {
    const at = this.noted;
    if (!at) return undefined;
    const roots = this.view().roots.map((r) => ({ ...r, unit: r.panel ? undefined : this.units.get(r.id) }));
    return canvasRecord(roots, { place: at.place, file: at.file, ...(at.unit ? { unit: at.unit } : {}), focus: this.state.focus, mode: at.mode });
  }
  private scheduleSave() {
    if (this.status !== 'read') return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), SAVE_MS);
  }
  /** Saves the canvas when it differs from what was saved last: a moment after a change, before a share, and as the app goes. */
  async save(): Promise<void> {
    clearTimeout(this.saveTimer);
    const doc = this.record();
    if (this.status !== 'read' || !doc || !this.noted) return;
    const text = JSON.stringify(doc);
    if (text === this.saved) return;
    this.saved = text;
    await this.client.call('canvas.set', { changeSetId: this.noted.changeSetId, canvas: doc }).catch(() => {
      this.saved = '';
    });
  }

  // ---------------------------------------------------------------- following the address

  /**
   * The address says where the reviewer is. The tree it names becomes your place: one already open
   * is returned to, as it was; a file otherwise takes over a file's root nothing was opened from, or
   * starts a tree below the others (rootsWith). The focus stays on a pane of that tree, or goes to its
   * root, and the view goes there. Called as the page is drawn, so nothing here is drawn again at once.
   */
  note(at: Noted) {
    const was = this.noted;
    this.noted = at;
    if (at.file) {
      if (at.unit) this.units.set(at.file, at.unit);
      else this.units.delete(at.file);
    }
    // The canvas has gone elsewhere and the address is still to follow: what it says is not news.
    // (A part drawn in the meantime, such as the empty canvas, tells it again.)
    if (this.state.heading !== undefined && was?.place === at.place && at.place !== this.state.heading) return;
    const moved = !!was && was.place !== at.place;
    const roots = rootsWith(this.state.roots, this.state.place, at.place, at.shown);
    for (const r of this.state.roots) if (!roots.some((x) => x.id === r.id)) this.trails.closeAll(r.id);
    const focus = this.state.focus === 'home' || this.state.focus === 'out' || this.treeOf(this.state.focus) === at.place ? this.state.focus : 'home';
    const heading = moved || at.place === this.state.heading ? undefined : this.state.heading;
    const change: Partial<CanvasState> = { roots, place: at.place, focus: moved && focus === 'out' ? 'home' : focus, heading };
    if (moved && this.arrival === 'rest') Object.assign(change, { map: false, floatOpen: false });
    const s = this.state;
    const same = roots.length === s.roots.length && roots.every((r, i) => r.id === s.roots[i]!.id) && at.place === s.place && change.focus === s.focus && heading === s.heading && !(change.map === false && s.map) && !(change.floatOpen === false && s.floatOpen);
    // Nothing to draw again when only the unit or the way of listing changed: the record keeps those.
    if (same) this.scheduleSave();
    else this.emit(change);
    const how = this.arrival;
    this.arrival = 'rest';
    if (moved && how !== 'none') this.reveal(this.state.focus, how);
  }

  /**
   * Makes a tree your place from the canvas: a pane of it was touched, or the lane went there. Returns
   * its root's id, for the address to follow; the canvas is drawn so at once.
   */
  goTo(id: string, how: 'smooth' | 'none'): string | undefined {
    if (id === this.here) return undefined;
    this.arrival = how;
    this.commit(() => ({ heading: id }));
    return id;
  }

  /** Your place: the tree the canvas went to, or the address's. */
  get here(): string {
    return this.state.heading ?? this.noted?.place ?? this.state.place;
  }

  /** The tree a side trip is in, by its root's id. */
  treeOf(id: string): string | undefined {
    return this.state.roots.find((r) => this.trails.get(r.id).some((p) => p.id === id))?.id;
  }
  /** A side trip, wherever it is. */
  pane(id: string): Pane | undefined {
    for (const r of this.state.roots) {
      const p = this.trails.get(r.id).find((x) => x.id === id);
      if (p) return p;
    }
    return undefined;
  }
  /** The unit last in focus in an open file. */
  unitOf(path: string): string | undefined {
    return this.units.get(path);
  }

  // ---------------------------------------------------------------- side trips

  /** Opens a side trip from a pane, or goes to the one that already shows this. It takes the focus. */
  open(target: PaneTarget, from: Origin, live: boolean): { id: string; existing: boolean } {
    this.settle();
    const { pane, existing } = this.trails.open(from.root, target, from.pane);
    if (!live && !existing) this.asked.add(pane.id);
    this.commit(() => ({ hover: undefined }));
    this.setFocus(pane.id);
    return { id: pane.id, existing };
  }

  /**
   * Opens the tree a panel starts, just below the tree you are in (last when that is not known), or
   * finds it when it is open, its panel as given. Returns its id. It does not become your place: goTo.
   */
  openTree(panel: PaneTarget): string {
    this.settle();
    const id = panelRootId(panel);
    const roots = rootsWith(this.state.roots, this.here, id, undefined, panel).map((r) => (r.id === id ? { ...r, panel } : r));
    this.commit(() => ({ roots, hover: undefined }));
    return id;
  }

  /**
   * Opens a line of panes on a tree, each from the one before, the first from `from`: the stops of a
   * line of inquiry walked. A pane already on the tree is gone on from instead of opened twice.
   * Nothing takes the focus: the walk gives it to the stop it goes to.
   */
  openLine(root: string, targets: readonly PaneTarget[], from: string, live: boolean): Array<{ id: string; existing: boolean }> {
    this.settle();
    let at = from;
    const opened = targets.map((target) => {
      const { pane, existing } = this.trails.open(root, target, at);
      if (!live && !existing) this.asked.add(pane.id);
      at = pane.id;
      return { id: pane.id, existing };
    });
    this.commit(() => ({ hover: undefined }));
    return opened;
  }

  /** The address's place, made the store's own before a change is made to the trees. */
  private settle() {
    const place = this.here;
    if (place === this.state.place) return;
    this.state = { ...this.state, roots: rootsWith(this.state.roots, this.state.place, place, this.noted?.shown), place };
  }

  /**
   * Closes a side trip. On its own, that one pane: what was opened from it stays, one step in, and
   * hangs from the pane this one was opened from. With `branch` (Shift held), everything opened
   * from it closes too: that line of inquiry from there on, the panes to its right.
   */
  closeTrip(id: string, branch: boolean): { gone: number; kept: number } {
    this.settle();
    const tree = this.treeOf(id);
    if (!tree) return { gone: 0, kept: 0 };
    const kept = branch ? [] : this.trails.children(tree, id);
    const gone = branch ? subtreeOf(this.trails.get(tree), id).length : 1;
    const origin = branch ? this.trails.closeBranch(tree, id) : this.trails.closeOne(tree, id);
    this.asked.delete(id);
    // Focus stays where it is when its pane is still there (something closed elsewhere, from the map).
    // When the focused pane went, focus goes to the pane that took its place: the first one opened
    // from it. With none left, to the pane it was opened from.
    const focus = this.state.focus;
    const stays = focus === 'home' || focus === 'out' || !!this.pane(focus);
    this.commit(() => ({ hover: undefined }));
    this.setFocus(stays ? focus : (kept[0]?.id ?? origin), { quiet: stays });
    return { gone, kept: kept.length };
  }

  /**
   * Closes the side trips of your place. A file's tree keeps its file; a panel's tree goes whole, and
   * your place moves on as closeTree says, which is returned: the address is to follow.
   * Other trees stay; the map closes those.
   */
  closeAll(): string | undefined {
    this.settle();
    const here = this.here;
    if (this.state.roots.find((r) => r.id === here)?.panel) return this.closeTree(here).place;
    this.trails.closeAll(here);
    this.commit(() => ({ map: false, focus: 'home' }));
    this.goHome();
    return undefined;
  }

  /**
   * Closes a tree, its root with it: any tree, the last one too, which leaves nothing open
   * (decision 0023). When the tree was your place, your place moves on, and the tree it moves to is
   * returned: the address is to follow. It moves to the file the outline marks when its tree is open,
   * else to the tree before (the one after, for the first); with none left, to no tree.
   */
  closeTree(id: string): { trips: number; empty: boolean; place: string | undefined } {
    this.settle();
    const trips = this.trails.get(id).length;
    this.trails.closeAll(id);
    const roots = this.state.roots;
    const at = roots.findIndex((r) => r.id === id);
    if (at < 0) return { trips, empty: !roots.length, place: undefined };
    const rest = roots.filter((r) => r.id !== id);
    let place: string | undefined;
    if (id === this.here) {
      const file = this.noted?.file;
      place = rest.find((r) => r.id === file)?.id ?? rest[Math.max(0, at - 1)]?.id ?? NO_TREE;
    }
    if (!roots[at]!.panel) this.units.delete(id);
    if (place) this.arrival = 'none';
    this.commit(() => ({ roots: rest, focus: 'home', map: this.state.map && rest.length > 0, hover: undefined, ...(place ? { place, heading: place } : {}) }));
    if (place && place !== NO_TREE && !this.state.map) this.goHome();
    return { trips, empty: !rest.length, place };
  }

  // ---------------------------------------------------------------- focus and moving around

  /**
   * Gives a pane the focus, and brings it into view unless `quiet`. Moving to the outline opens it;
   * moving away closes it when it floats over the panes.
   */
  setFocus(id: string, opts: { quiet?: boolean; how?: 'smooth' | 'jump' | 'rest' } = {}) {
    const known = id === 'home' || id === 'out' || !!this.pane(id);
    const focus = known ? id : 'home';
    const dock = dockOf(this.state.frame.width, this.state.outlineOpen, this.state.floatOpen);
    if (focus === 'out') this.toggleOutline(true);
    else if (!dock.anchored && this.state.floatOpen) this.toggleOutline(false);
    if (focus !== this.state.focus) this.commit(() => ({ focus }));
    if (!opts.quiet) this.reveal(focus, opts.how ?? 'smooth');
  }

  /** Back to your place: its file in focus, the view at its start. */
  goHome() {
    this.setFocus('home', { quiet: true });
    const lane = this.view().layout.boxes.get(rootKey(this.here))?.lane ?? 0;
    this.setLane(lane);
    this.scrollTo(0, lane * laneStep(this.view().layout), true);
  }

  /** h and l: back to the pane this one was opened from, and on to the pane opened from it on the lane in view. */
  movePane(by: -1 | 1) {
    const { focus, lane } = this.state;
    const place = this.here;
    if (by < 0) {
      const pane = this.pane(focus);
      return this.setFocus(focus === 'home' ? 'out' : (pane?.from ?? 'home'));
    }
    if (focus === 'out') return this.setFocus('home');
    const kids = this.trails.children(focus === 'home' ? place : (this.treeOf(focus) ?? place), focus);
    const boxes = this.view().layout.boxes;
    const next = kids.find((k) => { const b = boxes.get(k.id); return !!b && lane >= b.lane && lane < b.lane + b.span; }) ?? kids[0];
    if (next) this.setFocus(next.id);
  }

  /**
   * J and K: the lane below or above, which is the next line of inquiry. Focus goes to the pane on it
   * nearest the focused one. A pane that spans both lanes keeps the focus, and only the view moves.
   * The lane may belong to another file's tree: the file returned is to become your place.
   */
  moveLane(by: -1 | 1): string | undefined {
    const { layout } = this.view();
    const lane = this.state.lane + by;
    const cur = layout.boxes.get(this.boxKey(this.state.focus)) ?? layout.boxes.get(rootKey(this.here));
    if (!cur) return undefined;
    const best = nearestOn(layout, lane, cur);
    if (!best) return undefined;
    const root = best.startsWith('root:') ? best.slice(5) : this.treeOf(best);
    const focus = best.startsWith('root:') ? 'home' : best;
    this.setLane(lane);
    if (root && root !== this.here) {
      this.commit(() => ({ focus }));
      return this.goTo(root, 'smooth');
    }
    this.setFocus(focus);
    return undefined;
  }

  /** The line of inquiry in view. The trail bar follows it. */
  setLane(lane: number) {
    if (lane !== this.state.lane) this.emit({ lane });
  }

  private boxKey(id: string) {
    return id === 'home' || id === 'out' ? rootKey(this.here) : id;
  }

  /**
   * Brings a pane into view. A pane that spans the lane in view is already on it; otherwise the view
   * goes to the pane's own lane. The map shows everything: there it does nothing.
   */
  reveal(id: string, how: 'smooth' | 'jump' | 'rest' = 'smooth') {
    const strip = this.strip;
    const { layout } = this.view();
    const b = layout.boxes.get(this.boxKey(id));
    if (!strip || !b || this.state.map) return;
    const to = revealOf(b, layout, { x: strip.scrollLeft, y: strip.scrollTop, lane: this.state.lane }, how === 'rest');
    this.setLane(to.lane);
    if (Math.abs(to.x - strip.scrollLeft) > 0.5 || Math.abs(to.y - strip.scrollTop) > 0.5) this.scrollTo(to.x, to.y, how === 'smooth');
  }

  /**
   * Brings a pane into view as the first of two: at the view's left edge, with `next` (a pane opened
   * from it) beside it, where both fit. Where they do not, the pane alone. The focus is not moved.
   */
  revealLeading(id: string, next: string) {
    const { layout } = this.view();
    const a = layout.boxes.get(this.boxKey(id));
    const b = layout.boxes.get(this.boxKey(next));
    this.reveal(a && b && b.x + b.w - a.x <= layout.viewWidth + 0.5 ? next : id);
  }

  private scrollTo(x: number, y: number, smooth: boolean) {
    this.goal = smooth ? { x, y, until: performance.now() + GLIDE_MS } : undefined;
    this.strip?.scrollTo({ left: x, top: y, behavior: smooth ? 'smooth' : 'auto' });
  }

  // ---------------------------------------------------------------- the map, widths and the outline

  /** The map: the whole canvas scaled to fit. Leaving it returns to the pane in focus at full size. */
  toggleMap(on = !this.state.map) {
    if (on === this.state.map) return;
    this.commit(() => ({ map: on, hover: undefined }));
    if (on) this.strip?.scrollTo({ left: 0, top: 0 });
    else this.reveal(this.state.focus, 'rest');
  }
  /** On the map: a pane clicked is returned to at full size. */
  zoomTo(id: string) {
    this.setFocus(id, { quiet: true });
    this.toggleMap(false);
  }
  /** On the map: the close button the pointer is on, to mark what it would close. */
  hoverClose(hover: CanvasState['hover']) {
    if (hover?.id !== this.state.hover?.id || hover?.tree !== this.state.hover?.tree) this.emit({ hover });
  }

  /** Gives a pane one of the three widths: a side trip, or with 'home' your place. */
  setWidth(id: string, width: number) {
    this.settle();
    if (id === 'home' || id.startsWith('root:')) {
      const root = id === 'home' ? this.here : id.slice(5);
      this.commit(() => ({ roots: this.state.roots.map((r) => (r.id === root ? { ...r, width } : r)) }));
    } else {
      const tree = this.treeOf(id);
      if (!tree) return;
      this.trails.resize(tree, id, width);
      this.commit(() => {});
    }
    const focus = id.startsWith('root:') ? 'home' : id;
    this.reveal(focus, 'rest');
    this.setFocus(focus, { quiet: true });
  }
  /** w: the pane in focus takes the next of the three widths. */
  cycleWidth() {
    const focus = this.state.focus;
    const place = this.here;
    const pane = this.pane(focus);
    const now = pane ? pane.width : (this.view().roots.find((r) => r.id === place)?.width ?? 1);
    this.setWidth(pane ? pane.id : 'home', nextWidth(now));
  }

  /** Opens or folds the outline. Anchored, the choice is remembered; floating, it lasts until a file is picked. */
  toggleOutline(open?: boolean) {
    const dock = dockOf(this.state.frame.width, this.state.outlineOpen, this.state.floatOpen);
    const next = open ?? !dock.open;
    if (next === dock.open) return;
    if (dock.anchored) writeOutlinePref(next);
    this.commit(() => (dock.anchored ? { outlineOpen: next } : { floatOpen: next }));
    // Pane widths follow the outline: bring the focused pane back to rest.
    this.reveal(this.state.focus, 'rest');
  }

  // ---------------------------------------------------------------- the view, as plain DOM

  /**
   * The element the canvas scrolls in, as it arrives (and null as it goes). Its size lays the
   * canvas out; a new size moves every pane, and the focused one is kept in view.
   */
  attach = (strip: HTMLElement | null) => {
    this.detach?.();
    this.detach = undefined;
    this.strip = strip ?? undefined;
    if (!strip) return;
    const view = strip.ownerDocument.defaultView ?? window;
    const measure = () => ({ width: strip.clientWidth, height: strip.clientHeight });
    const resized = new ResizeObserver(() => {
      const frame = measure();
      if (frame.width === this.state.frame.width && frame.height === this.state.frame.height) return this.reveal(this.state.focus, 'jump');
      this.commit(() => ({ frame }));
      this.reveal(this.state.focus, 'jump');
    });
    resized.observe(strip);
    const onScroll = () => {
      if (this.framePending) return;
      this.framePending = view.requestAnimationFrame(() => {
        this.framePending = 0;
        this.position = { x: strip.scrollLeft, y: strip.scrollTop };
        for (const l of this.positionListeners) l();
      });
    };
    const onWheel = () => {
      this.lastWheel = performance.now();
      this.goal = undefined;
    };
    const onTouch = () => {
      this.goal = undefined;
    };
    const onEnd = () => this.snap();
    strip.addEventListener('scroll', onScroll, { passive: true });
    strip.addEventListener('wheel', onWheel, { passive: true });
    strip.addEventListener('touchstart', onTouch, { passive: true });
    strip.addEventListener('scrollend', onEnd);
    this.detach = () => {
      resized.disconnect();
      strip.removeEventListener('scroll', onScroll);
      strip.removeEventListener('wheel', onWheel);
      strip.removeEventListener('touchstart', onTouch);
      strip.removeEventListener('scrollend', onEnd);
      clearTimeout(this.snapTimer);
    };
  };

  /** When scrolling ends and the wheel is idle, glide to the nearest lane: across, the view stays where it was put. */
  private snap() {
    const strip = this.strip;
    if (!strip || this.state.map) return;
    if (this.goal) {
      const arrived = Math.abs(strip.scrollLeft - this.goal.x) <= 1 && Math.abs(strip.scrollTop - this.goal.y) <= 1;
      if (!arrived && performance.now() < this.goal.until) return;
      this.goal = undefined;
    }
    const idle = performance.now() - this.lastWheel;
    if (idle < WHEEL_IDLE_MS) {
      clearTimeout(this.snapTimer);
      this.snapTimer = setTimeout(() => this.snap(), WHEEL_IDLE_MS - idle);
      return;
    }
    const to = snapOf(this.view().layout, { x: strip.scrollLeft, y: strip.scrollTop });
    this.setLane(to.lane);
    if (Math.abs(to.y - strip.scrollTop) > 1) strip.scrollTo({ top: to.y, behavior: 'smooth' });
  }

  /** The app goes: what changed in the last moment is not lost. */
  dispose() {
    this.detach?.();
    void this.save();
  }

}
