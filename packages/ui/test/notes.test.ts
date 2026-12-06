// The notes written into a review (decision 0014) as the page draws them, worked out with no page:
// where each stands, what its heading says, its text, the lines it keeps in the diff, and what is
// said when one arrives.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Inquiry } from '@raven/protocol';
import { walkPanes } from '@raven/protocol/capture';
import { begunInWords, freshInquiries, freshInWords, noteAuthor, noteHeading, notedLines, noteLine, notesOf, noteWhere, prose, staleInWords, stopsInWords } from '../src/model/notes.ts';
import type { LineRow } from '../src/model/rows.ts';

const inquiry = (id: string, title: string, stops: Inquiry['stops'], over: Partial<Inquiry> = {}): Inquiry => ({ id, title, author: 'An agent', at: '2026-11-28T10:00:00Z', stops, ...over });
const counted = inquiry('q1', 'How the hundredth is counted', [
  { id: 's1', path: 'calc.go', line: 102, body: '`f100` returns its own number.' },
  { id: 's2', path: 'note.go', body: 'A new file.' },
  { id: 's3', path: 'calc.go', line: 14, endLine: 15, body: 'The first of the twelfths.', author: 'Rae', stale: true },
]);
const mine = inquiry('q2', 'Notes', [{ id: 't1', path: 'calc.go', line: 26, body: 'And the second.' }], { author: 'Rae' });

test('the notes about a file, each with its inquiry and its place there', () => {
  assert.deepEqual(notesOf([counted, mine], 'calc.go').map((n) => [n.inquiry.id, n.stop.id, n.index]), [['q1', 's1', 0], ['q1', 's3', 2], ['q2', 't1', 0]]);
  assert.deepEqual(notesOf([counted, mine], 'go.mod'), []);
  const [first, third] = notesOf([counted], 'calc.go');
  assert.deepEqual([noteHeading(first!), noteHeading(third!)], ['How the hundredth is counted, 1 of 3: line 102', 'How the hundredth is counted, 3 of 3: lines 14 to 15']);
  assert.deepEqual([noteAuthor(first!), noteAuthor(third!)], ['An agent', 'Rae']);
  assert.equal(noteWhere(counted.stops[1]!), 'this file');
  assert.deepEqual(counted.stops.map(noteLine), [102, undefined, 15]);
  assert.deepEqual([staleInWords(counted.stops[2]!), staleInWords({ ...counted.stops[1]!, stale: true })], ['These lines have changed since this was written.', 'This file has gone since this was written.']);
  assert.deepEqual([stopsInWords(1), stopsInWords(3)], ['1 stop', '3 stops']);
  assert.equal(begunInWords(counted), 'Begun by An agent. It explains; it asks nothing of anybody.');
});

test('a note is plain text in paragraphs, with `code` set apart, and never markup', () => {
  assert.deepEqual(prose('It is counted by `f100`, which the change left alone.\n\nThe change is in every twelfth.'), [
    [{ text: 'It is counted by ', code: false }, { text: 'f100', code: true }, { text: ', which the change left alone.', code: false }],
    [{ text: 'The change is in every twelfth.', code: false }],
  ]);
  assert.deepEqual(prose('<b>bold</b> `<i>`'), [[{ text: '<b>bold</b> ', code: false }, { text: '<i>', code: true }]]);
  assert.deepEqual(prose('`a` and `b`'), [[{ text: 'a', code: true }, { text: ' and ', code: false }, { text: 'b', code: true }]]);
});

test('a line a note is about is kept in the diff; a note about the whole file keeps none', () => {
  const row = (n: number | undefined, type: LineRow['type'] = 'context'): LineRow => ({ kind: 'line', type, ...(n ? { newLine: n } : {}), oldLine: 1, text: '' });
  const noted = notedLines(notesOf([counted], 'calc.go'))!;
  assert.deepEqual([13, 14, 15, 16, 101, 102, 103].map((n) => noted(row(n))), [false, true, true, false, false, true, false]);
  assert.equal(noted(row(undefined, 'remove')), false, 'a removed line is not the code as it stands');
  assert.equal(notedLines(notesOf([counted], 'note.go')), undefined);
  assert.equal(notedLines([]), undefined);
});

test('what was written since the page last asked: a new inquiry, or one written again', () => {
  assert.deepEqual(freshInquiries([], [counted]).map((q) => q.id), ['q1']);
  assert.deepEqual(freshInquiries([counted], [counted, mine]).map((q) => q.id), ['q2']);
  assert.deepEqual(freshInquiries([counted, mine], [{ ...counted, at: '2026-11-28T11:00:00Z' }, mine]).map((q) => q.id), ['q1']);
  assert.deepEqual(freshInquiries([counted, mine], [mine]), [], 'one taken away is nothing new');
  assert.equal(freshInWords(counted), 'An agent wrote out a line of inquiry: "How the hundredth is counted". It is at the top of the outline.');
});

test('a walk shares a pane between stops one after another down a file, and starts one anywhere else', () => {
  const at = (path: string, line?: number, endLine?: number) => ({ path, ...(line !== undefined ? { line } : {}), ...(endLine !== undefined ? { endLine } : {}) });
  const panes = (stops: Parameters<typeof walkPanes>[0]) => walkPanes(stops).map((p) => `${p.path}:${p.line}${p.end !== undefined ? `-${p.end}` : ''} [${p.stops.join(',')}]`);
  // As in a walk of PR #323: stops down one file share a pane, a little apart or touching.
  assert.deepEqual(panes([at('a.sh', 121, 142), at('a.sh', 153, 178), at('a.sh', 179, 195), at('a.sh', 196, 214)]), ['a.sh:121-214 [0,1,2,3]']);
  // Another file, back up the file, or far below the last: a pane of its own.
  assert.deepEqual(panes([at('a.sh', 30, 38), at('b.sh', 40), at('b.sh', 10), at('b.sh', 200)]), ['a.sh:30-38 [0]', 'b.sh:40-40 [1]', 'b.sh:10-10 [2]', 'b.sh:200-200 [3]']);
  // The same file again after another: a new pane, not the first one's.
  assert.deepEqual(panes([at('a.sh', 1), at('b.sh', 1), at('a.sh', 5)]), ['a.sh:1-1 [0]', 'b.sh:1-1 [1]', 'a.sh:5-5 [2]']);
  // A stop about the whole file joins the pane of its file it comes among; alone, it shows the top of the file.
  assert.deepEqual(panes([at('a.sh'), at('a.sh', 50, 60), at('a.sh')]), ['a.sh:50-60 [0,1,2]']);
  assert.deepEqual(panes([at('c.sh')]), ['c.sh:1 [0]']);
});
