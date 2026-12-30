// A file's rows and its syntax colours, worked out once for each answer the host gave about the
// file, and kept as long as that answer is: every part that draws the file shares them.
import type { FileView } from '@raven/protocol';
import { foldsIn } from '../../../model/code.ts';
import { tokenLines, type Tok } from '../../../model/highlight.ts';
import { allRows, foldRows, type LineRow, type Row } from '../../../model/rows.ts';

export interface FileRows {
  /** Every line, the change marked in it. */
  all: LineRow[];
  /** The diff: the changed lines, three around each, and the rest folded. Its lines are rows of `all`. */
  diff: Row[];
  /** How many runs the diff folds. None: the diff and the whole file are the same. */
  folds: number;
}

const rows = new WeakMap<FileView, FileRows>();

export function rowsOf(view: FileView): FileRows {
  let known = rows.get(view);
  if (!known) {
    const all = allRows(view);
    const diff = foldRows(all, 3);
    rows.set(view, (known = { all, diff, folds: foldsIn(diff) }));
  }
  return known;
}

export interface FileTokens {
  old: Tok[][];
  new: Tok[][];
}

const tokens = new WeakMap<FileView, FileTokens>();

/** The tokens of each line of both texts, as the engine coloured them. The old text is read only when lines of it are shown, as removed. */
export function tokensOf(view: FileView): FileTokens {
  let known = tokens.get(view);
  if (!known) {
    const removed = view.removed.length > 0 || view.newText === undefined;
    known = { old: removed ? tokenLines(splitLines(view.oldText), view.oldTokens) : [], new: tokenLines(splitLines(view.newText), view.newTokens) };
    tokens.set(view, known);
  }
  return known;
}

/** A line's tokens: from the side it is read on, or the line as one plain token. */
export function lineTokens(all: FileTokens, row: LineRow): Tok[] {
  const side = row.type === 'remove' ? all.old : all.new;
  const n = row.type === 'remove' ? row.oldLine : row.newLine;
  return (n !== undefined ? side[n - 1] : undefined) ?? [{ text: row.text }];
}

const splitLines = (text: string | undefined) => (text ?? '').split('\n');
