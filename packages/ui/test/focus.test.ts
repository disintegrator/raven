import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment, FileView, FocusFold, Inquiry, Segment } from '@raven/protocol';
import { focusRows, foldedByUnit, foldsThatHold } from '../src/model/focus.ts';
import { notesOf } from '../src/model/notes.ts';
import { progressOf } from '../src/model/outline.ts';
import { allRows, type ShownRow } from '../src/model/rows.ts';

// a.go: twelve lines; the change removes old line 4 and adds new lines 4, 5 and 10.
const OLD = Array.from({ length: 10 }, (_, i) => `old ${i + 1}`);
const NEW = [...OLD.slice(0, 3), 'new 4', 'new 5', ...OLD.slice(4, 8), 'new 10', ...OLD.slice(8)];
const VIEW: FileView = { path: 'a.go', oldText: `${OLD.join('\n')}\n`, newText: `${NEW.join('\n')}\n`, added: [[4, 5], [10, 10]], removed: [[4, 4]], segments: [] };
const fold = (id: string, side: 'new' | 'old', line: number, endLine?: number, why = 'a rename'): FocusFold => ({ id, path: 'a.go', side, line, ...(endLine ? { endLine } : {}), why, quote: '' });
const shape = (rows: readonly ShownRow[]) =>
  rows.map((r) => (r.kind === 'gap' ? `gap ${r.count}` : r.kind === 'fold' ? `fold ${r.ids.join('+')} +${r.added} -${r.removed}` : `${r.type[0]} ${r.oldLine ?? ''}:${r.newLine ?? ''}`));

test('a shut fold is one row, keeps no lines around it, and folds beside it that say the same are one row', () => {
  const rows = allRows(VIEW);
  const folds = [fold('o4', 'old', 4), fold('n4', 'new', 4, 5)];
  assert.deepEqual(shape(focusRows(rows, folds, new Set(), 1)), ['gap 3', 'fold o4+n4 +2 -1', 'gap 3', 'c 8:9', 'a :10', 'c 9:11', 'gap 1']);
  // Opened, its lines are back, with the lines around them.
  assert.deepEqual(shape(focusRows(rows, folds, new Set(['o4', 'n4']), 1)).slice(0, 5), ['gap 2', 'c 3:3', 'r 4:', 'a :4', 'a :5']);
  // Folds that say different things are a row each.
  assert.deepEqual(shape(focusRows(rows, [fold('o4', 'old', 4, undefined, 'one'), fold('n4', 'new', 4, 5, 'two')], new Set(), 1)).slice(0, 3), ['gap 3', 'fold o4 +0 -1', 'fold n4 +2 -0']);
});

test('a fold with a note or a comment on its lines is let go, as is a stale one; a note about the whole file stops none', () => {
  const folds = [fold('n4', 'new', 4, 5), fold('n10', 'new', 10), fold('o4', 'old', 4), { ...fold('st', 'new', 10), stale: true }];
  const inquiry = (stops: Inquiry['stops']): Inquiry => ({ id: 'q', title: 'Why', author: 'An agent', at: '', stops });
  const notes = notesOf([inquiry([{ id: 's1', path: 'a.go', line: 5, body: 'Here.' }, { id: 's2', path: 'a.go', body: 'The file.' }])], 'a.go');
  const comment: Comment = { id: 'c', anchor: { path: 'a.go', side: 'old', line: 4 }, body: 'Why?', quote: '', at: '', sent: false };
  assert.deepEqual(foldsThatHold(folds, notes, [comment]).map((f) => f.id), ['n10']);
  assert.deepEqual(foldsThatHold(folds, [], []).map((f) => f.id), ['n4', 'n10', 'o4']);
});

test('folded lines count towards no unit: neither read nor to be read', () => {
  const unit = (name: string, head: [number, number] | undefined, base: [number, number] | undefined, additions: number, deletions: number): Segment =>
    ({ key: `a.go#${name}`, path: 'a.go', name, kind: 'func', fingerprint: name, added: [], removed: [], additions, deletions, ...(head ? { head } : {}), ...(base ? { base } : {}) });
  const units = [unit('One', [3, 6], [3, 5], 2, 1), unit('Two', [9, 11], [8, 10], 1, 0)];
  const folded = foldedByUnit([fold('o4', 'old', 4), fold('n4', 'new', 4, 5)], units);
  assert.deepEqual([...folded], [['a.go#One', 3]]);
  // One is all folded: viewed or not, it adds nothing. Two is to read.
  assert.deepEqual(progressOf(units, { 'a.go#One': 'viewed' }, folded), { done: 0, total: 1, percent: 0, folded: 3 });
  assert.deepEqual(progressOf(units, { 'a.go#Two': 'viewed' }, folded), { done: 1, total: 1, percent: 100, folded: 3 });
});
