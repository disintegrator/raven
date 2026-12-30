// What the code of a file is drawn from, as plain data: its rows in order with the heading of each
// unit where the unit begins, what is said under each line (the comments on it, the notes about it,
// a comment being written), the lines that match a search, and where each name stands in its line.
import type { ChangedFile, Comment, Segment } from '@raven/protocol';
import type { Tok } from './highlight.ts';
import type { OriginPiece } from './history.ts';
import { noteLine, type NoteAt } from './notes.ts';
import type { FoldRow, GapRow, LineRow, Row, ShownRow } from './rows.ts';

/**
 * One thing in the code, top to bottom: a unit's heading, a line, a folded run, or something said
 * under a line: a comment being written, a note, a comment. Above a run of removed lines, where its
 * code came from (model/history.ts). Each has a key of its own.
 */
export type CodeItem =
  | { kind: 'unit'; key: string; unit: Segment }
  | { kind: 'line'; key: string; row: LineRow }
  | { kind: 'gap'; key: string; row: GapRow }
  | { kind: 'fold'; key: string; row: FoldRow }
  | { kind: 'composer'; key: string; at: LineAt }
  | { kind: 'note'; key: string; note: NoteAt }
  | { kind: 'comment'; key: string; comment: Comment }
  | { kind: 'origin'; key: string; pieces: OriginPiece[] };

/** A line's key: which side it is on and its numbers, which no other line of the file has. */
export const lineKey = (row: LineRow) => `${row.type}:${row.oldLine ?? ''}:${row.newLine ?? ''}`;

/** A line as a comment names it: a removed line by its old number, any other by its new one. */
export interface LineAt {
  side: 'old' | 'new';
  line: number;
}
export const lineAt = (row: LineRow): LineAt => (row.type === 'remove' ? { side: 'old', line: row.oldLine ?? 0 } : { side: 'new', line: row.newLine ?? 0 });
export const lineAtKey = (at: LineAt) => `${at.side}:${at.line}`;

/** What is said under the lines of one file. */
export interface Said {
  /** The comments on the file. Each stands under the last line it is about, on its side. */
  comments?: readonly Comment[];
  /** The notes about lines of the file. Each stands under the last of its lines, as it stands now. */
  notes?: readonly NoteAt[];
  /** The lines a comment is being written under. */
  composing?: readonly LineAt[];
}

/**
 * The rows with each unit's heading before its first changed line, and under each line what is
 * said of it: the comment being written first, then the notes about it, then the comments on it.
 * In a new file every line is changed, and the heading stands before the unit's first line.
 */
export function codeItems(rows: readonly ShownRow[], units: readonly Segment[], status: ChangedFile['status'], said: Said = {}): CodeItem[] {
  const byKey = new Map(units.map((u) => [u.key, u]));
  const headed = new Set<string>();
  const comments = group(said.comments ?? [], (c) => lineAtKey({ side: c.anchor.side, line: c.anchor.endLine ?? c.anchor.line }));
  const notes = group((said.notes ?? []).filter((n) => n.stop.line !== undefined), (n) => String(noteLine(n.stop)));
  const composing = new Set((said.composing ?? []).map(lineAtKey));
  const items: CodeItem[] = [];
  for (const row of rows) {
    if (row.kind === 'gap') {
      items.push({ kind: 'gap', key: `gap:${row.oldStart}:${row.newStart}`, row });
      continue;
    }
    // A fold is changed lines: the unit they are of is headed above it, when nothing of it was shown before.
    if (row.kind === 'fold') {
      const unit = row.segmentKey ? byKey.get(row.segmentKey) : undefined;
      if (unit && !headed.has(unit.key)) {
        headed.add(unit.key);
        items.push({ kind: 'unit', key: `unit:${unit.key}`, unit });
      }
      items.push({ kind: 'fold', key: `fold:${row.fold.id}`, row });
      continue;
    }
    const unit = row.segmentKey ? byKey.get(row.segmentKey) : undefined;
    if (unit && !headed.has(unit.key) && (row.type !== 'context' || status === 'added')) {
      headed.add(unit.key);
      items.push({ kind: 'unit', key: `unit:${unit.key}`, unit });
    }
    items.push({ kind: 'line', key: lineKey(row), row });
    const at = lineAt(row);
    const where = lineAtKey(at);
    if (composing.has(where)) items.push({ kind: 'composer', key: `composer:${where}`, at });
    // Notes are about the code as it stands: a removed line has none.
    if (row.type !== 'remove') for (const note of notes.get(String(row.newLine)) ?? []) items.push({ kind: 'note', key: `note:${note.inquiry.id}:${note.stop.id}`, note });
    for (const comment of comments.get(where) ?? []) items.push({ kind: 'comment', key: `comment:${comment.id}`, comment });
  }
  return items;
}

function group<T>(list: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of list) {
    const key = keyOf(item);
    const known = out.get(key);
    if (known) known.push(item);
    else out.set(key, [item]);
  }
  return out;
}

/** How many runs the diff folds away. None: the diff and the whole file show the same. */
export const foldsIn = (rows: readonly Row[]) => rows.reduce((n, row) => n + (row.kind === 'gap' ? 1 : 0), 0);

/** The rows whose text has the query in it, whatever the case: their places in `rows`. */
export function findHits(rows: readonly LineRow[], query: string): number[] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const hits: number[] = [];
  rows.forEach((row, i) => {
    if (row.text.toLowerCase().includes(needle)) hits.push(i);
  });
  return hits;
}

/** The hit after `at` (or before it, `by` -1), round from the last to the first. `at` -1 is before the first. */
export const stepHit = (at: number, by: number, count: number) => (count ? (((at + by) % count) + count) % count : -1);

/** The lines about one line: twelve before it and forty from it, for a glimpse of a place. */
export function windowAround(rows: readonly LineRow[], line: number): LineRow[] {
  const i = Math.max(0, rows.findIndex((r) => (r.newLine ?? r.oldLine ?? 0) >= line));
  return rows.slice(Math.max(0, i - 12), i + 40);
}

/**
 * The rows of lines `start` to `end` of the file as it stands, and the removed lines that touch
 * them: a removed line stands between two lines that are there, and is in when either of them is.
 */
export function rowsBetween(rows: readonly LineRow[], start: number, end: number): LineRow[] {
  // For each row, the line that is there after it: a removed line's next neighbour.
  const next: number[] = [];
  let after = Infinity;
  for (let i = rows.length - 1; i >= 0; i--) {
    next[i] = after;
    if (rows[i]!.newLine !== undefined) after = rows[i]!.newLine!;
  }
  let before = 0;
  return rows.filter((r, i) => {
    if (r.newLine !== undefined) return (before = r.newLine) >= start && r.newLine <= end;
    return before <= end && next[i]! >= start;
  });
}

/**
 * Is this line, numbered `o` and `n` on the two sides (0 where it has none), at the place named, or
 * past it? Lines are in the file's order, so the first one that is takes the place of one gone.
 */
export const atOrPast = (line: { o: number; n: number }, place: { o: number; n: number }) => (place.n > 0 && line.n >= place.n) || (place.o > 0 && line.o >= place.o);

/** A piece of a line of code. A name worth looking up says where it begins and the name written before its dot. */
export interface Piece extends Tok {
  col?: number;
  qualifier?: string;
}

/** The name written before a dot at the end of some text: `bufio` in "scanner := bufio.". */
const QUALIFIER = /([A-Za-z_$][\w$]*)\s*\??\.\s*$/;

/** A line's tokens, each name with its column and the qualifier before it, for lookups. */
export function piecesOf(toks: readonly Tok[]): Piece[] {
  let before = '';
  return toks.map((t) => {
    const col = before.length;
    const qualifier = t.ident ? QUALIFIER.exec(before)?.[1] : undefined;
    before += t.text;
    if (!t.ident) return t;
    return qualifier ? { ...t, col, qualifier } : { ...t, col };
  });
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text made safe to put in HTML, as text or as the value of an attribute in double quotes. */
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/**
 * A line of code as HTML: each piece with a class as a span of that class, each name as a span that
 * says what a lookup needs (data-name, data-col, data-q). One element for a line's text, not one
 * for each piece of it: a long file has hundreds of thousands of pieces. `classOf` names the class
 * a piece's token classes are drawn with, and whether the piece is a name, which looks clickable.
 */
export function piecesHtml(pieces: readonly Piece[], classOf: (classes: string | undefined, name: boolean) => string | undefined): string {
  let html = '';
  for (const p of pieces) {
    const text = escapeHtml(p.text);
    const cls = p.cls || p.ident ? classOf(p.cls, !!p.ident) : undefined;
    const attributes = `${cls ? ` class="${escapeHtml(cls)}"` : ''}${p.ident ? ` data-name="${text}" data-col="${p.col ?? 0}"${p.qualifier ? ` data-q="${escapeHtml(p.qualifier)}"` : ''}` : ''}`;
    html += attributes ? `<span${attributes}>${text}</span>` : text;
  }
  return html;
}
