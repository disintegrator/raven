// The rows of a unified diff, rebuilt from both texts and the exact changed lines. Unchanged lines appear
// in the same order on both sides, so a two-pointer walk is enough; no patch text is needed.
import type { FileView, FocusFold, Segment } from '@raven/protocol';

export type LineRow = {
  kind: 'line';
  type: 'context' | 'add' | 'remove';
  oldLine?: number;
  newLine?: number;
  text: string;
  /** The review unit this line belongs to; context lines take the head-side declaration. */
  segmentKey?: string;
};
/** A run of unchanged lines folded away; `start` is the first old and new line it hides. */
export type GapRow = { kind: 'gap'; oldStart: number; newStart: number; count: number };
export type Row = LineRow | GapRow;
/** A run of changed lines an agent folded away, shut: one row saying how many and why (model/focus.ts). */
export type FoldRow = {
  kind: 'fold';
  /** The first fold of the run, which says why. */
  fold: FocusFold;
  /** Every fold of the run: folds side by side that say the same are one row (a line removed, and the line that took its place). */
  ids: string[];
  added: number;
  removed: number;
  segmentKey?: string;
};
/** A row as the code shows it: in the Focus view, some are folds. */
export type ShownRow = Row | FoldRow;

const toSet = (ranges: Array<[number, number]>) => {
  const s = new Set<number>();
  for (const [a, b] of ranges) for (let n = a; n <= b; n++) s.add(n);
  return s;
};

function splitLines(text: string | undefined): string[] {
  if (text === undefined || text === '') return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** Every line of the file as a diff row, with nothing folded. */
export function allRows(view: FileView): LineRow[] {
  const oldLines = splitLines(view.oldText);
  const newLines = splitLines(view.newText);
  const removed = toSet(view.removed);
  const added = toSet(view.added);
  const newKey = keyLookup(view.segments, 'head');
  const oldKey = keyLookup(view.segments, 'base');
  const rows: LineRow[] = [];
  let i = 1;
  let j = 1;
  // Without a base text (added file) every head line is added, and the reverse for deletions.
  const noOld = view.oldText === undefined;
  const noNew = view.newText === undefined;
  while (i <= oldLines.length || j <= newLines.length) {
    if (i <= oldLines.length && (removed.has(i) || noNew)) {
      rows.push(withKey({ kind: 'line', type: 'remove', oldLine: i, text: oldLines[i - 1]! }, oldKey(i)));
      i++;
    } else if (j <= newLines.length && (added.has(j) || noOld)) {
      rows.push(withKey({ kind: 'line', type: 'add', newLine: j, text: newLines[j - 1]! }, newKey(j)));
      j++;
    } else if (i <= oldLines.length && j <= newLines.length) {
      rows.push(withKey({ kind: 'line', type: 'context', oldLine: i, newLine: j, text: newLines[j - 1]! }, newKey(j)));
      i++;
      j++;
    } else break; // texts disagree with the changed lines; stop rather than invent rows
  }
  return rows;
}

const withKey = (row: LineRow, key: string | undefined): LineRow => (key ? { ...row, segmentKey: key } : row);

function keyLookup(segments: Segment[], side: 'head' | 'base') {
  const spans = segments.flatMap((s) => (s[side] ? [{ key: s.key, from: s[side]![0], to: s[side]![1] }] : [])).sort((a, b) => a.from - b.from);
  return (line: number) => spans.find((s) => line >= s.from && line <= s.to)?.key;
}

/**
 * Rows with unchanged runs folded, keeping `context` lines around each change. `also` names other
 * lines to keep, with the lines around them: ones that something is said about.
 */
export function diffRows(view: FileView, context = 3, also?: (row: LineRow) => boolean): Row[] {
  return foldRows(allRows(view), context, also);
}

/** The same, from rows already made: the rows it keeps are those rows, not copies of them. */
export function foldRows(rows: readonly LineRow[], context = 3, also?: (row: LineRow) => boolean): Row[] {
  const keep = Array.from({ length: rows.length }, () => false);
  rows.forEach((r, idx) => {
    if (r.type === 'context' && !also?.(r)) return;
    for (let k = Math.max(0, idx - context); k <= Math.min(rows.length - 1, idx + context); k++) keep[k] = true;
  });
  const out: Row[] = [];
  for (let idx = 0; idx < rows.length; ) {
    if (keep[idx]) {
      out.push(rows[idx]!);
      idx++;
      continue;
    }
    let end = idx;
    while (end < rows.length && !keep[end]) end++;
    const first = rows[idx]!;
    out.push({ kind: 'gap', oldStart: first.oldLine ?? 0, newStart: first.newLine ?? 0, count: end - idx });
    idx = end;
  }
  return out;
}

/** Expands one gap back into its lines. */
export function expandGap(view: FileView, gap: GapRow): LineRow[] {
  return allRows(view).filter((r) => r.type === 'context' && r.newLine !== undefined && r.newLine >= gap.newStart && r.newLine < gap.newStart + gap.count);
}
