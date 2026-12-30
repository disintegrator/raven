// The Focus view (decision 0016), as plain data: which of the runs an agent folded away hold, the
// rows of a file with each of those that is shut as one row, and how many changed lines of each unit
// they take, which are never counted as read.
//
// A fold holds while its lines read as they did when it was written, and nothing is said about them:
// a note on them, or a comment, says there is something to read there, so they are shown.
import type { Comment, FocusFold, Segment } from '@raven/protocol';
import type { NoteAt } from './notes.ts';
import type { LineRow, ShownRow } from './rows.ts';

/** How many lines a fold takes. */
export const foldSize = (f: FocusFold) => (f.endLine ?? f.line) - f.line + 1;

const meets = (f: FocusFold, side: 'new' | 'old', from: number, to: number) => f.side === side && f.line <= to && (f.endLine ?? f.line) >= from;

/**
 * The folds that hold: not stale, and with no note and no comment on their lines. Notes are about
 * the file as it stands, so only a fold of added lines can meet one; a note about a whole file
 * says nothing about any line, and stops no fold.
 */
export function foldsThatHold(folds: readonly FocusFold[], notes: readonly NoteAt[], comments: readonly Comment[]): FocusFold[] {
  return folds.filter(
    (f) =>
      !f.stale &&
      !notes.some((n) => n.stop.path === f.path && n.stop.line !== undefined && meets(f, 'new', n.stop.line, n.stop.endLine ?? n.stop.line)) &&
      !comments.some((c) => c.anchor.path === f.path && meets(f, c.anchor.side, c.anchor.line, c.anchor.endLine ?? c.anchor.line)),
  );
}

/** The fold a line is on, if any: an added line by its new number, a removed one by its old. */
function foldOf(row: LineRow, folds: readonly FocusFold[]): FocusFold | undefined {
  if (row.type === 'add' && row.newLine !== undefined) return folds.find((f) => meets(f, 'new', row.newLine!, row.newLine!));
  if (row.type === 'remove' && row.oldLine !== undefined) return folds.find((f) => meets(f, 'old', row.oldLine!, row.oldLine!));
  return undefined;
}

/**
 * The rows of a file in the Focus view: each fold that is shut as one row where its lines were,
 * and the unchanged lines folded as the diff folds them, keeping `context` lines around each change
 * that is shown and each line `also` names. The lines of a shut fold keep no lines around them.
 */
export function focusRows(rows: readonly LineRow[], folds: readonly FocusFold[], open: ReadonlySet<string>, context = 3, also?: (row: LineRow) => boolean): ShownRow[] {
  const shut = folds.filter((f) => !open.has(f.id));
  const on = rows.map((r) => (shut.length ? foldOf(r, shut) : undefined));
  const keep = Array.from({ length: rows.length }, () => false);
  rows.forEach((r, idx) => {
    if (on[idx] || (r.type === 'context' && !also?.(r))) return;
    for (let k = Math.max(0, idx - context); k <= Math.min(rows.length - 1, idx + context); k++) keep[k] = true;
  });
  const out: ShownRow[] = [];
  for (let idx = 0; idx < rows.length; ) {
    const fold = on[idx];
    if (fold) {
      // Folds side by side that say the same are one row: a line removed and the one that took its place.
      const ids = new Set<string>();
      let added = 0;
      let removed = 0;
      let end = idx;
      for (; end < rows.length && on[end] && on[end]!.why === fold.why; end++) {
        ids.add(on[end]!.id);
        if (rows[end]!.type === 'remove') removed++;
        else added++;
      }
      const first = rows[idx]!;
      out.push({ kind: 'fold', fold, ids: [...ids], added, removed, ...(first.segmentKey ? { segmentKey: first.segmentKey } : {}) });
      idx = end;
      continue;
    }
    if (keep[idx]) {
      out.push(rows[idx]!);
      idx++;
      continue;
    }
    let end = idx;
    while (end < rows.length && !keep[end] && !on[end]) end++;
    const first = rows[idx]!;
    out.push({ kind: 'gap', oldStart: first.oldLine ?? 0, newStart: first.newLine ?? 0, count: end - idx });
    idx = end;
  }
  return out;
}

/**
 * How many changed lines of each unit the folds that hold take: lines of the file as it stands
 * belong to the unit whose head lines they are in, removed lines to the one whose base lines they are in.
 */
export function foldedByUnit(folds: readonly FocusFold[], segments: readonly Segment[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of folds) {
    const end = f.endLine ?? f.line;
    for (let n = f.line; n <= end; n++) {
      const unit = segments.find((s) => {
        if (s.path !== f.path) return false;
        const span = f.side === 'new' ? s.head : s.base;
        return !!span && n >= span[0] && n <= span[1];
      });
      if (unit) out.set(unit.key, (out.get(unit.key) ?? 0) + 1);
    }
  }
  return out;
}
