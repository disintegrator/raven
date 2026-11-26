// The strip of side-trip panes, as plain data. Each lookup opens a pane right after the pane it came
// from; panes after it shift right and are never resized. Opening a place already on the trail goes
// there instead of opening it twice. Each home (a guide step or a file) keeps its own trail.

export type PaneTarget =
  /** A name clicked in code: where, on which side of the diff, at which column, and what was before the dot. */
  | { kind: 'symbol'; name: string; path: string; line: number; side?: 'old' | 'new'; col?: number; qualifier?: string }
  | { kind: 'place'; path: string; line: number; label?: string }
  /** The commits that shaped a declaration: lines start to end of a file at the merge base. */
  | { kind: 'history'; path: string; start: number; end: number; name: string }
  /** One commit: its message, author, pull request and files. */
  | { kind: 'commit'; sha: string; label?: string };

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
  return false;
}

export function label(target: PaneTarget): string {
  switch (target.kind) {
    case 'symbol': return target.qualifier ? `${target.qualifier}.${target.name}` : target.name;
    case 'place': return target.label ?? `${target.path.slice(target.path.lastIndexOf('/') + 1)}:${target.line}`;
    case 'history': return `${target.name} history`;
    case 'commit': return target.label ?? target.sha.slice(0, 10);
  }
}

export class Trails {
  private readonly trails = new Map<string, Pane[]>();
  private seq = 0;

  /** The trail of one home, in strip order. */
  get(home: string): readonly Pane[] {
    return this.trails.get(home) ?? [];
  }

  /** Opens a pane after `from`, or returns the pane that already shows this target. */
  open(home: string, target: PaneTarget, from: string, section?: Pane['section']): { pane: Pane; existing: boolean } {
    const list = this.trails.get(home) ?? [];
    const existing = list.find((p) => sameTarget(p.target, target));
    if (existing) {
      if (section) existing.section = section;
      return { pane: existing, existing: true };
    }
    const origin = list.findIndex((p) => p.id === from);
    const pane: Pane = { id: `p${++this.seq}`, target, from: origin >= 0 ? from : 'home', width: 1, ...(section ? { section } : {}) };
    list.splice(origin + 1, 0, pane);
    this.trails.set(home, list);
    return { pane, existing: false };
  }

  /** Closes one pane and returns the id that should take focus. */
  close(home: string, id: string): string {
    const list = this.trails.get(home) ?? [];
    const idx = list.findIndex((p) => p.id === id);
    if (idx < 0) return 'home';
    list.splice(idx, 1);
    return idx > 0 ? list[idx - 1]!.id : 'home';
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

  /** Moves a trail to a new home, for the guided and classic toggle. */
  carry(from: string, to: string): void {
    const list = this.trails.get(from);
    if (!list?.length || this.trails.get(to)?.length) return;
    this.trails.set(to, list);
    this.trails.delete(from);
  }

  /** Pane order for moving focus with h and l: 'outline', 'home', then the trail. */
  order(home: string): string[] {
    return ['outline', 'home', ...this.get(home).map((p) => p.id)];
  }
}
