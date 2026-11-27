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
