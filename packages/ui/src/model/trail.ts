// Side trips as a tree, as plain data. Each lookup opens a pane from the pane it was clicked in. The
// first trip from a pane continues that pane's line of inquiry; every later trip from the same pane
// starts a new line. Opening a place already on the tree goes there instead of opening it twice. Each
// home (a guide step or a file) keeps its own tree.
//
// A home's panes are kept in a list where a pane comes after the pane it was opened from, and the
// trips from one pane come in their order: first the one that continues its line, then each fork.
// That is the order of opening until a pane is closed on its own (closeOne).

import type { PaneTarget } from '@raven/protocol';

// What a pane shows is part of the canvas record, which is saved and shared: it is defined with the
// other records (protocol/records.ts).
export type { PaneTarget } from '@raven/protocol';

export interface Pane {
  id: string;
  target: PaneTarget;
  /** The pane this one was opened from: 'home' or another pane's id. */
  from: string;
  /** Width in half-views: 1 is half, 4/3 two thirds, 2 full. */
  width: number;
  /** Which section to scroll to: definition, references or implementations. */
  section?: 'definition' | 'references' | 'implementations';
}

/** Where a pane lies on the canvas. Home is depth 0, from lane 0, across every lane. */
export interface Placement {
  /** Panes between it and home, counting itself. */
  depth: number;
  /** The first lane it lies on, counted from the top. Lane 0 runs straight out of home. */
  lane: number;
  /**
   * How many lanes it spans: its own line and every line that forks from it or from what it led to.
   * So each lane, read from the left, is one whole line of inquiry from home to its end.
   */
  span: number;
}

export const WIDTHS = [1, 4 / 3, 2] as const;

const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);

/**
 * A name is the same pane wherever it was clicked: same name, written after the same qualifier
 * (`bufio.NewScanner` is not `risk.NewScanner`), in the same package. With a language server the
 * identity will be the definition. A place is the same pane when it is the same line.
 */
function sameTarget(a: PaneTarget, b: PaneTarget): boolean {
  if (a.kind === 'symbol' && b.kind === 'symbol') return a.name === b.name && (a.qualifier ?? '') === (b.qualifier ?? '') && dirOf(a.path) === dirOf(b.path);
  if (a.kind === 'place' && b.kind === 'place') return a.path === b.path && a.line === b.line;
  if (a.kind === 'history' && b.kind === 'history') return a.path === b.path && a.start === b.start && a.end === b.end;
  if (a.kind === 'commit' && b.kind === 'commit') return a.sha === b.sha;
  if (a.kind === 'inquiry' && b.kind === 'inquiry') return a.id === b.id;
  return false;
}

export function label(target: PaneTarget): string {
  switch (target.kind) {
    case 'symbol': return target.qualifier ? `${target.qualifier}.${target.name}` : target.name;
    case 'place': return target.label ?? `${target.path.slice(target.path.lastIndexOf('/') + 1)}:${target.line}`;
    case 'history': return `${target.name} history`;
    case 'commit': return target.label ?? target.sha.slice(0, 10);
    case 'inquiry': return target.title;
  }
}

/**
 * Where each pane of one home lies, home included, from its panes in their order (see Trails.place).
 * A pane's first trip stays on its lane, one step deeper. Each later trip takes the next free lane
 * below everything opened from the earlier ones.
 */
export function placeOf(panes: readonly Pane[]): Map<string, Placement> {
  const kids = new Map<string, Pane[]>();
  for (const p of panes) (kids.get(p.from) ?? kids.set(p.from, []).get(p.from)!).push(p);
  const out = new Map<string, Placement>();
  /** Places a pane and all opened from it; returns the last lane they use. */
  const walk = (id: string, depth: number, lane: number): number => {
    const at: Placement = { depth, lane, span: 1 };
    out.set(id, at);
    let last = lane;
    (kids.get(id) ?? []).forEach((k, i) => {
      last = walk(k.id, depth + 1, i === 0 ? lane : last + 1);
    });
    at.span = last - lane + 1;
    return last;
  };
  walk('home', 0, 0);
  return out;
}

export class Trails {
  /** Each home's panes: a pane after the one it was opened from, the trips from one pane in their order. */
  private readonly trails = new Map<string, Pane[]>();
  private seq = 0;

  /** The panes of one home, oldest first. */
  get(home: string): readonly Pane[] {
    return this.trails.get(home) ?? [];
  }

  /** Opens a pane from `from` ('home' or a pane's id), or returns the pane that already shows this target. */
  open(home: string, target: PaneTarget, from: string, section?: Pane['section']): { pane: Pane; existing: boolean } {
    const list = this.trails.get(home) ?? [];
    const existing = list.find((p) => sameTarget(p.target, target));
    if (existing) {
      if (section) existing.section = section;
      // A walk's pane is opened again with its stops as they are now written: how far its lines reach may have changed.
      if (existing.target.kind === 'place' && target.kind === 'place' && target.inquiry !== undefined) existing.target = target;
      return { pane: existing, existing: true };
    }
    const pane: Pane = { id: `p${++this.seq}`, target, from: list.some((p) => p.id === from) ? from : 'home', width: 1, ...(section ? { section } : {}) };
    list.push(pane);
    this.trails.set(home, list);
    return { pane, existing: false };
  }

  /**
   * Puts back the panes of one home as they were saved, with the ids they had. A pane whose origin is
   * not among those before it hangs from home, so what is put back is always a tree.
   */
  restore(home: string, panes: Pane[]): void {
    const list: Pane[] = [];
    for (const p of panes) {
      if (list.some((x) => x.id === p.id)) continue;
      list.push({ ...p, from: list.some((x) => x.id === p.from) ? p.from : 'home' });
      // New panes are numbered after the ones put back.
      const n = Number(/^p(\d+)$/.exec(p.id)?.[1] ?? 0);
      if (n > this.seq) this.seq = n;
    }
    if (list.length) this.trails.set(home, list);
    else this.trails.delete(home);
  }

  /** The panes opened from a pane, oldest first. The first continues its line; the rest are forks. */
  children(home: string, id: string): Pane[] {
    return this.get(home).filter((p) => p.from === id);
  }

  /** From the first pane out of home down to this one. Empty for home. */
  path(home: string, id: string): Pane[] {
    const byId = new Map(this.get(home).map((p) => [p.id, p]));
    const out: Pane[] = [];
    for (let p = byId.get(id); p; p = byId.get(p.from)) out.unshift(p);
    return out;
  }

  /**
   * Where each pane lies, home included. A pane's first trip stays on its lane, one step deeper. Each
   * later trip takes the next free lane below everything opened from the earlier ones, so a line of
   * inquiry and all that grew from it stay together.
   */
  place(home: string): Map<string, Placement> {
    return placeOf(this.get(home));
  }

  /** A pane and everything opened from it, oldest first. */
  subtree(home: string, id: string): Pane[] {
    const within = new Set([id]);
    // Panes are in opening order, so a pane always comes after the one it was opened from.
    return this.get(home).filter((p) => (p.id === id || within.has(p.from)) && within.add(p.id));
  }

  /** How many lines of inquiry there are: one for each pane nothing was opened from. */
  lines(home: string): number {
    const list = this.get(home);
    const parents = new Set(list.map((p) => p.from));
    return list.filter((p) => !parents.has(p.id)).length;
  }

  /**
   * Closes one pane and keeps what was opened from it. Those panes now hang from the pane this one
   * was opened from, in its place among that pane's trips: so every line that ran through it keeps
   * its lane, and comes one step in. Returns what it was opened from.
   */
  closeOne(home: string, id: string): string {
    const list = this.trails.get(home) ?? [];
    const at = list.findIndex((p) => p.id === id);
    if (at < 0) return 'home';
    const pane = list[at]!;
    const trips = list.filter((p) => p.from === id);
    for (const p of trips) p.from = pane.from;
    // Its trips come after it in the list, so everything before it stays where it is.
    const rest = list.filter((p) => p !== pane && !trips.includes(p));
    rest.splice(at, 0, ...trips);
    this.trails.set(home, rest);
    return pane.from;
  }

  /** Closes a pane and everything opened from it: that line of inquiry, from there on. Returns what it was opened from. */
  closeBranch(home: string, id: string): string {
    const list = this.trails.get(home) ?? [];
    const pane = list.find((p) => p.id === id);
    if (!pane) return 'home';
    const gone = new Set(this.subtree(home, id));
    this.trails.set(home, list.filter((p) => !gone.has(p)));
    return pane.from;
  }

  closeAll(home: string): void {
    this.trails.delete(home);
  }

  /** Cycles a pane's width through half, two thirds and full. */
  widen(home: string, id: string): number {
    const pane = this.get(home).find((p) => p.id === id);
    if (!pane) return 1;
    const i = WIDTHS.findIndex((w) => Math.abs(w - pane.width) < 0.01);
    pane.width = WIDTHS[(i + 1) % WIDTHS.length]!;
    return pane.width;
  }

  /** Gives a pane one of the three widths. Any other number is left unasked: the pane keeps its width. */
  resize(home: string, id: string, width: number): number {
    const pane = this.get(home).find((p) => p.id === id);
    if (!pane) return 1;
    const known = WIDTHS.find((w) => Math.abs(w - width) < 0.01);
    if (known !== undefined) pane.width = known;
    return pane.width;
  }

  /** Moves a tree to a new home, for the guided and classic toggle. */
  carry(from: string, to: string): void {
    const list = this.trails.get(from);
    if (!list?.length || this.trails.get(to)?.length) return;
    this.trails.set(to, list);
    this.trails.delete(from);
  }
}
