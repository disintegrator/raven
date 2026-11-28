// The history of the code a change touches as the page draws it, worked out with no page: how old a
// commit reads, what the lane beside each line says, and what is said above a run of removed lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FileBlame } from '@raven/protocol';
import { codeItems, type CodeItem } from '../src/model/code.ts';
import { ago, ageOf, changesInWords, commitName, dateOf, diffLineKind, laneCells, plainSubject, sameText, withOrigins } from '../src/model/history.ts';
import type { LineRow, Row } from '../src/model/rows.ts';

const NOW = 1_800_000_000;
const DAY = 86_400;
const blame: FileBlame = {
  at: 'base',
  runs: [
    { start: 1, end: 3, sha: 'aaaaaaa1' },
    { start: 4, end: 6, sha: 'bbbbbbb2' },
    { start: 7, end: 9, sha: 'aaaaaaa1' },
  ],
  commits: {
    aaaaaaa1: { sha: 'aaaaaaa1', subject: 'feat(x): add the parser', pr: 10, time: NOW - 400 * DAY },
    bbbbbbb2: { sha: 'bbbbbbb2', subject: 'guard empty input', time: NOW - 3 * DAY },
  },
};
const line = (type: LineRow['type'], oldLine?: number, newLine?: number): LineRow => ({ kind: 'line', type, oldLine, newLine, text: '' });

test('a commit is named by its pull request, else its short sha; its age in words and in four steps', () => {
  assert.deepEqual([commitName({ pr: 10, sha: 'aaaaaaa1' }), commitName({ sha: 'bbbbbbb2c' })], ['#10', 'bbbbbbb']);
  assert.deepEqual([0.5, 1, 3, 20, 70, 200, 400, 800].map((d) => ago(NOW - d * DAY, NOW)), ['today', '1 day ago', '3 days ago', '3 weeks ago', '2 months ago', '7 months ago', '1 year ago', '2 years ago']);
  assert.deepEqual([3, 30, 200, 400].map((d) => ageOf(NOW - d * DAY, NOW)), [1, 2, 3, 4]);
  assert.equal(dateOf(0), '1970-01-01');
  assert.deepEqual([plainSubject('feat(x): add y'), plainSubject('fix!: z'), plainSubject('plain words')], ['add y', 'z', 'plain words']);
  assert.ok(sameText('Why:\r\nit broke.\n', '  Why:\nit broke.'));
  assert.deepEqual([changesInWords(1, false), changesInWords(40, true)], ['1 change before this review', '40+ changes before this review']);
  assert.deepEqual(['@@ -1 +1 @@', '+a', '-b', ' c'].map(diffLineKind), ['hunk', 'add', 'remove', 'context']);
});

test('the lane names a commit where it changes from the line shown above, and says the rest on hover', () => {
  // Lines 1 to 9 at the base; 5 and 6 removed, an added line between, and a folded run hiding 8.
  const rows: Row[] = [line('context', 1, 1), line('context', 2, 2), line('context', 3, 3), line('context', 4, 4), line('remove', 5), line('remove', 6), line('add', undefined, 5), { kind: 'gap', oldStart: 7, newStart: 6, count: 2 }, line('context', 9, 8)];
  const cells = laneCells(rows, blame, NOW);
  assert.deepEqual([...cells].map(([n, c]) => [n, c.text, c.age]), [[1, '#10', 4], [2, '', 4], [3, '', 4], [4, 'bbbbbbb', 1], [5, '', 1], [6, '', 1], [9, '#10', 4]]);
  assert.equal(cells.get(4)!.title, 'bbbbbbb, 3 days ago: guard empty input');
  assert.equal(cells.get(1)!.name, '#10');
  // A line not in the blame (a new file's) has no lane.
  assert.equal(laneCells([line('add', undefined, 1)], blame, NOW).size, 0);
});

test('above each run of removed lines, the commits that wrote it; one described before is only named again', () => {
  const rows: Row[] = [line('remove', 2), line('remove', 3), line('remove', 4), line('context', 7, 2), line('remove', 8), line('remove', 9)];
  const items = withOrigins(codeItems(rows, [], 'modified'), blame, NOW);
  const said = (item: CodeItem) => (item.kind === 'origin' ? item.pieces.map((p) => (typeof p === 'string' ? p : `[${p.name}]`)).join('') : item.kind === 'line' ? `${item.row.type} ${item.row.oldLine}` : item.kind);
  assert.deepEqual(items.map(said), [
    'These removed lines were added in [#10] (2 lines, 1 year ago: add the parser) and [bbbbbbb] (1 line).',
    'remove 2', 'remove 3', 'remove 4', 'context 7',
    'These removed lines were also added in [#10].',
    'remove 8', 'remove 9',
  ]);
  // Each commit named is one to open.
  const first = items[0]!;
  assert.deepEqual(first.kind === 'origin' && first.pieces.filter((p) => typeof p !== 'string'), [{ sha: 'aaaaaaa1', name: '#10' }, { sha: 'bbbbbbb2', name: 'bbbbbbb' }]);
  // One line, one commit.
  const one = withOrigins(codeItems([line('remove', 5)], [], 'modified'), blame, NOW);
  assert.deepEqual(one.map(said), ['This removed line was added in [bbbbbbb], 3 days ago: guard empty input.', 'remove 5']);
});
