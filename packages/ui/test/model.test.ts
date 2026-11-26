import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FileView } from '@paseo-review/protocol';
import { allRows, diffRows, expandGap, Trails, type LineRow } from '../src/index.ts';

const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join('\n') + '\n';
const view = (over: Partial<FileView>): FileView => ({ path: 'x.go', added: [], removed: [], segments: [], ...over });
const show = (rows: ReturnType<typeof diffRows>) =>
  rows.map((r) => (r.kind === 'gap' ? `~${r.count}` : `${r.type[0]}${r.oldLine ?? '-'}:${r.newLine ?? '-'}`));

test('rows pair unchanged lines and put removals before additions', () => {
  const oldText = 'a\nb\nc\n';
  const newText = 'a\nB\nc\nd\n';
  const rows = allRows(view({ oldText, newText, removed: [[2, 2]], added: [[2, 2], [4, 4]] }));
  assert.deepEqual(rows.map((r) => `${r.type[0]}${r.oldLine ?? '-'}:${r.newLine ?? '-'} ${r.text}`), ['c1:1 a', 'r2:- b', 'a-:2 B', 'c3:3 c', 'a-:4 d']);
});

test('unchanged runs fold into gaps that expand back to the same lines', () => {
  const oldText = lines(20);
  const newText = oldText.replace('line 10\n', 'line ten\n');
  const v = view({ oldText, newText, removed: [[10, 10]], added: [[10, 10]] });
  const rows = diffRows(v, 2);
  assert.deepEqual(show(rows), ['~7', 'c8:8', 'c9:9', 'r10:-', 'a-:10', 'c11:11', 'c12:12', '~8']);
  const gap = rows[0]!;
  assert.ok(gap.kind === 'gap');
  assert.deepEqual(expandGap(v, gap).map((r: LineRow) => r.newLine), [1, 2, 3, 4, 5, 6, 7]);
});

test('added and deleted files are all additions or all removals', () => {
  assert.deepEqual(show(diffRows(view({ newText: 'a\nb\n', added: [[1, 2]] }))), ['a-:1', 'a-:2']);
  assert.deepEqual(show(diffRows(view({ oldText: 'a\nb\n', removed: [[1, 2]] }))), ['r1:-', 'r2:-']);
});

test('rows carry the key of their review unit', () => {
  const segments = [
    { key: 'x.go#A', path: 'x.go', name: 'A', kind: 'func' as const, fingerprint: '1', head: [1, 2] as [number, number], base: [1, 2] as [number, number], added: [[2, 2]] as Array<[number, number]>, removed: [[2, 2]] as Array<[number, number]>, additions: 1, deletions: 1 },
  ];
  const rows = allRows(view({ oldText: 'func A() {\n}\n', newText: 'func A() {\n }\n', removed: [[2, 2]], added: [[2, 2]], segments }));
  assert.deepEqual(rows.map((r) => r.segmentKey), ['x.go#A', 'x.go#A', 'x.go#A']);
});

test('trails open after their origin, never twice, and belong to one home', () => {
  const t = new Trails();
  const a = t.open('step:6.1', { kind: 'symbol', name: 'decide', path: 'c.go', line: 188 }, 'home').pane;
  const b = t.open('step:6.1', { kind: 'place', path: 'c.go', line: 471 }, a.id).pane;
  const c = t.open('step:6.1', { kind: 'symbol', name: 'apply', path: 'c.go', line: 207 }, b.id).pane;
  // Branching from the middle inserts right after the origin; the rest shift right.
  const d = t.open('step:6.1', { kind: 'symbol', name: 'certState', path: 'c.go', line: 128 }, a.id).pane;
  assert.deepEqual(t.get('step:6.1').map((p) => p.id), [a.id, d.id, b.id, c.id]);
  // Opening a place already on the trail goes there.
  const again = t.open('step:6.1', { kind: 'symbol', name: 'decide', path: 'c.go', line: 188 }, c.id, 'references');
  assert.deepEqual([again.existing, again.pane.id, again.pane.section], [true, a.id, 'references']);
  assert.equal(t.get('step:6.2').length, 0);
  assert.equal(t.close('step:6.1', d.id), a.id);
  assert.deepEqual([t.widen('step:6.1', a.id), t.widen('step:6.1', a.id), t.widen('step:6.1', a.id)], [4 / 3, 2, 1]);
  t.carry('step:6.1', 'file:c.go');
  assert.deepEqual([t.get('step:6.1').length, t.get('file:c.go').length], [0, 3]);
  assert.deepEqual(t.order('file:c.go'), ['outline', 'home', a.id, b.id, c.id]);
});

test('a name is one pane wherever it was clicked in its package', () => {
  const t = new Trails();
  const a = t.open('h', { kind: 'symbol', name: 'decide', path: 'tg/c.go', line: 188 }, 'home').pane;
  assert.equal(t.open('h', { kind: 'symbol', name: 'decide', path: 'tg/c.go', line: 471 }, a.id).pane.id, a.id);
  assert.notEqual(t.open('h', { kind: 'symbol', name: 'decide', path: 'other/x.go', line: 3 }, a.id).pane.id, a.id);
});
