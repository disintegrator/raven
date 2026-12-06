// How a snapshot names what it holds. A snapshot keeps the answer to each call the page made to draw
// the review, under a name made from the call; a page that shows a snapshot asks the same way and is
// given the same answer. Nothing here needs a schema, so a page can use it without carrying one.

/** Parts of a call that do not change what it asks: which open change it names, how long to wait, the folder on that machine. */
const NOT_ASKED = new Set(['changeSetId', 'wait', 'dir']);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The name an answer is kept under in a snapshot: the method, and what was asked of it. */
export function captureKey(method: string, input: unknown): string {
  const asked = typeof input === 'object' && input !== null
    ? Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k]) => !NOT_ASKED.has(k)))
    : {};
  return `${method} ${stable(asked)}`;
}

/** The lines a place pane reads of a file that is not part of the change: some before the line, more after. */
export const placeLines = (line: number): { start: number; end: number } => ({ start: Math.max(1, line - 12), end: line + 40 });

/**
 * The lines a pane of a walk shows: all of its stops' lines, from a few before the first to a few
 * after the last, and some twenty at the least, so a stop of one line has code around it.
 */
export const walkLines = (line: number, end: number): { start: number; end: number } => ({ start: Math.max(1, line - 6), end: Math.max(end + 6, line + 20) });

/** Where a stop of a line of inquiry is, as far as its pane goes. */
export interface StopAt {
  path: string;
  line?: number | undefined;
  endLine?: number | undefined;
}

/** A pane a walk opens: a file, the lines it shows, and the stops it holds, by their place in the walk. */
export interface WalkPane {
  path: string;
  /** Its first stop's first line; 1 when its stops are about the whole file. */
  line: number;
  /** The last line a stop of it is about. None when its stops are about the whole file. */
  end?: number;
  stops: number[];
}

/** How far below the stops before it a stop may be and still share their pane: further, and the code between is more than the stops. */
export const WALK_GAP = 40;

/**
 * The panes a walk of these stops opens, in its order (decision 0020). Stops one after another in
 * one file, each further down it than the last and not far below it, share a pane: the walk reads
 * down the file there, as a person would. A stop about the whole file joins the pane of its file it
 * comes among. A stop in another file, or back up the file, or far below, starts a pane.
 */
export function walkPanes(stops: readonly StopAt[]): WalkPane[] {
  const panes: Array<{ path: string; first?: number; last?: number; stops: number[] }> = [];
  stops.forEach((s, i) => {
    const pane = panes.at(-1);
    const end = s.line === undefined ? undefined : (s.endLine ?? s.line);
    const joins = pane !== undefined && pane.path === s.path && (s.line === undefined || pane.last === undefined || (s.line > pane.last && s.line - pane.last <= WALK_GAP));
    if (!joins) {
      panes.push({ path: s.path, ...(s.line !== undefined ? { first: s.line, last: end } : {}), stops: [i] });
      return;
    }
    pane.stops.push(i);
    if (s.line !== undefined) {
      pane.first ??= s.line;
      pane.last = Math.max(pane.last ?? end!, end!);
    }
  });
  return panes.map((p) => ({ path: p.path, line: p.first ?? 1, ...(p.last !== undefined ? { end: p.last } : {}), stops: p.stops }));
}
