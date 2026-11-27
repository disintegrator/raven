import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FileView } from '@raven/protocol';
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

test('side trips form a tree: the first trip from a pane carries its line on, later ones start new lanes', () => {
  const t = new Trails();
  const H = 'step:6.1';
  const sym = (name: string, line: number) => ({ kind: 'symbol' as const, name, path: 'c.go', line });
  // One line of inquiry: decide, its call site, apply.
  const a = t.open(H, sym('decide', 188), 'home').pane;
  const b = t.open(H, { kind: 'place', path: 'c.go', line: 471 }, a.id).pane;
  const c = t.open(H, sym('apply', 207), b.id).pane;
  assert.deepEqual([...t.place(H)], [
    ['home', { depth: 0, lane: 0, span: 1 }], [a.id, { depth: 1, lane: 0, span: 1 }], [b.id, { depth: 2, lane: 0, span: 1 }], [c.id, { depth: 3, lane: 0, span: 1 }],
  ]);
  assert.equal(t.lines(H), 1);

  // Back at decide, another name: a second line, on the lane below the first.
  const d = t.open(H, sym('certState', 128), a.id).pane;
  const e = t.open(H, sym('phase', 131), d.id).pane;
  // And a third, from your place: below everything that grew out of decide.
  const f = t.open(H, sym('failed', 512), 'home').pane;
  // A fork from the first line again: it goes below that line's own forks, and the third line moves down.
  const g = t.open(H, sym('renew', 301), b.id).pane;
  const lane = (id: string) => t.place(H).get(id)!.lane;
  assert.deepEqual([a, b, c, g, d, e, f].map((p) => [lane(p.id), t.place(H).get(p.id)!.depth]), [[0, 1], [0, 2], [0, 3], [1, 3], [2, 2], [2, 3], [3, 1]]);
  assert.equal(t.lines(H), 4);
  // A pane spans every lane that grows from it, so each lane reads as one whole line from your place.
  const span = (id: string) => t.place(H).get(id)!.span;
  assert.deepEqual(['home', a.id, b.id, c.id, d.id, f.id].map(span), [4, 3, 2, 1, 1, 1]);
  assert.deepEqual(t.subtree(H, b.id).map((p) => p.id), [b.id, c.id, g.id]);
  assert.deepEqual(t.path(H, e.id).map((p) => p.id), [a.id, d.id, e.id]);
  assert.deepEqual(t.children(H, a.id).map((p) => p.id), [b.id, d.id]);

  // Opening a place already on the tree goes there.
  const again = t.open(H, sym('decide', 188), c.id, 'references');
  assert.deepEqual([again.existing, again.pane.id, again.pane.section], [true, a.id, 'references']);
  assert.equal(t.get('step:6.2').length, 0);

  // Closing a pane with what was opened from it takes that line from there on, and hands focus to the pane it came from.
  assert.equal(t.closeBranch(H, d.id), a.id);
  assert.deepEqual(t.get(H).map((p) => p.id), [a.id, b.id, c.id, f.id, g.id]);
  assert.deepEqual([lane(g.id), lane(f.id)], [1, 2], 'the lanes below close up');
  assert.deepEqual([t.widen(H, a.id), t.widen(H, a.id), t.widen(H, a.id)], [4 / 3, 2, 1]);
  // A width can be asked for by name as well: one of the three, and nothing else.
  assert.deepEqual([t.resize(H, a.id, 2), t.resize(H, a.id, 4 / 3), t.resize(H, a.id, 5), t.resize(H, 'nobody', 2), t.get(H).find((p) => p.id === a.id)!.width], [2, 4 / 3, 4 / 3, 1, 4 / 3]);
  t.resize(H, a.id, 1);
  t.carry(H, 'file:c.go');
  assert.deepEqual([t.get(H).length, t.get('file:c.go').length], [0, 5]);
  // A pane opened from one that is gone hangs from your place.
  assert.equal(t.open('file:c.go', sym('orphan', 1), 'p999').pane.from, 'home');
});

test('closing one pane keeps what was opened from it: each line keeps its lane and comes one step in', () => {
  const t = new Trails();
  const H = 'file:c.go';
  const sym = (name: string, line: number) => ({ kind: 'symbol' as const, name, path: 'c.go', line });
  // The tree of the test above: decide, its call site and apply on the first lane; renew forks from
  // the call site; certState and phase fork from decide; failed starts from your place.
  const a = t.open(H, sym('decide', 188), 'home').pane;
  const b = t.open(H, { kind: 'place', path: 'c.go', line: 471 }, a.id).pane;
  const c = t.open(H, sym('apply', 207), b.id).pane;
  const d = t.open(H, sym('certState', 128), a.id).pane;
  const e = t.open(H, sym('phase', 131), d.id).pane;
  const f = t.open(H, sym('failed', 512), 'home').pane;
  const g = t.open(H, sym('renew', 301), b.id).pane;
  const at = (p: { id: string }) => { const where = t.place(H).get(p.id)!; return [t.get(H).find((x) => x.id === p.id)!.from, where.lane, where.depth]; };
  assert.deepEqual([c, g, d, e, f].map(at), [[b.id, 0, 3], [b.id, 1, 3], [a.id, 2, 2], [d.id, 2, 3], ['home', 3, 1]]);

  // The call site goes. What was opened from it hangs from decide, where the call site was among
  // decide's trips: apply still carries the first lane on, renew is still the fork below it.
  assert.equal(t.closeOne(H, b.id), a.id);
  assert.deepEqual(t.get(H).map((p) => p.id), [a.id, c.id, g.id, d.id, e.id, f.id]);
  assert.deepEqual(t.children(H, a.id).map((p) => p.id), [c.id, g.id, d.id]);
  assert.deepEqual([c, g, d, e, f].map(at), [[a.id, 0, 2], [a.id, 1, 2], [a.id, 2, 2], [d.id, 2, 3], ['home', 3, 1]], 'the same lanes, one step in');
  assert.equal(t.lines(H), 4);
  assert.deepEqual(t.path(H, c.id).map((p) => p.id), [a.id, c.id]);

  // The first pane out of your place goes: its trips hang from your place, ahead of the line that already did.
  assert.equal(t.closeOne(H, a.id), 'home');
  assert.deepEqual(t.children(H, 'home').map((p) => p.id), [c.id, g.id, d.id, f.id]);
  assert.deepEqual([c, g, d, e, f].map(at), [['home', 0, 1], ['home', 1, 1], ['home', 2, 1], [d.id, 2, 2], ['home', 3, 1]]);

  // A pane nothing was opened from simply goes, and the lanes below close up.
  assert.equal(t.closeOne(H, g.id), 'home');
  assert.deepEqual([c, d, e, f].map(at), [['home', 0, 1], ['home', 1, 1], [d.id, 1, 2], ['home', 2, 1]]);
  // One that is not there: nothing happens.
  assert.equal(t.closeOne(H, 'p999'), 'home');
  assert.equal(t.get(H).length, 4);

  // Saved and put back, it is the same tree: the list keeps the trips of a pane in their order.
  const again = new Trails();
  again.restore(H, t.get(H).map((p) => ({ ...p })));
  assert.deepEqual([...again.place(H)], [...t.place(H)]);
  // With everything opened from it, as before: certState takes phase along.
  assert.equal(t.closeBranch(H, d.id), 'home');
  assert.deepEqual(t.get(H).map((p) => p.id), [c.id, f.id]);
});

test('a name is one pane wherever it was clicked in its package', () => {
  const t = new Trails();
  const a = t.open('h', { kind: 'symbol', name: 'decide', path: 'tg/c.go', line: 188 }, 'home').pane;
  assert.equal(t.open('h', { kind: 'symbol', name: 'decide', path: 'tg/c.go', line: 471 }, a.id).pane.id, a.id);
  assert.notEqual(t.open('h', { kind: 'symbol', name: 'decide', path: 'other/x.go', line: 3 }, a.id).pane.id, a.id);
});

test('side trips are put back as they were saved, and new ones are numbered after them', async () => {
  const { Trails } = await import('../src/model/trail.ts');
  const t = new Trails();
  t.restore('file:a.go', [
    { id: 'p4', target: { kind: 'symbol', name: 'A', path: 'a.go', line: 3 }, from: 'home', width: 1 },
    { id: 'p7', target: { kind: 'place', path: 'b.go', line: 9 }, from: 'p4', width: 2 },
    // A pane whose origin is not among those before it hangs from the file, so the tree is always whole.
    { id: 'p9', target: { kind: 'commit', sha: 'abc' }, from: 'gone', width: 1 },
    { id: 'p4', target: { kind: 'commit', sha: 'twice' }, from: 'home', width: 1 },
  ]);
  assert.deepEqual(t.get('file:a.go').map((p) => [p.id, p.from, p.width]), [['p4', 'home', 1], ['p7', 'p4', 2], ['p9', 'home', 1]]);
  assert.deepEqual([...t.place('file:a.go')].map(([id, at]) => [id, at.depth, at.lane]), [['home', 0, 0], ['p4', 1, 0], ['p7', 2, 0], ['p9', 1, 1]]);
  const { pane } = t.open('file:a.go', { kind: 'symbol', name: 'B', path: 'a.go', line: 5 }, 'p7');
  assert.equal(pane.id, 'p10');
  t.restore('file:b.go', []);
  assert.deepEqual(t.get('file:b.go'), []);
});
