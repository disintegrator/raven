import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaneTarget } from '@raven/protocol';
import {
  canvasRecord, closedInWords, closedTreeInWords, covers, dockOf, fromLabel, fromRecord, inSight, journeyOf, layoutCanvas, isFileRoot, nearestOn, nextWidth, panelRootId, restOf, revealOf, rootKey, rootsWith,
  snapOf, subtreeOf, tallyOf, type Box, type CanvasRoot,
} from '../src/model/canvas.ts';
import type { Pane } from '../src/model/trail.ts';

const name = (n: string): PaneTarget => ({ kind: 'symbol', name: n, path: 'app.go', line: 1 });
const pane = (id: string, from: string, width = 1): Pane => ({ id, target: name(id), from, width });
const root = (path: string, panes: Pane[] = [], width = 1): CanvasRoot => ({ id: path, width, panes });
// A window 1,500 px wide, the outline open beside the panes: 1,220 px for them, two columns of 610.
const FRAME = { width: 1500, height: 900 };
const OPEN = dockOf(FRAME.width, true, false);
const HALF = 610 - 24;

test('the outline is anchored on a wide panel and floats on a narrow one, keeping the width of its rail', () => {
  assert.deepEqual(dockOf(1500, true, false), { anchored: true, open: true, width: 280, inset: 280 });
  assert.deepEqual(dockOf(1500, false, true), { anchored: true, open: false, width: 280, inset: 40 });
  // Floating, it opens over the panes: they keep their place beside the rail.
  assert.deepEqual(dockOf(800, true, true), { anchored: false, open: true, width: 320, inset: 40 });
  assert.deepEqual(dockOf(800, true, false), { anchored: false, open: false, width: 320, inset: 40 });
});

test('a file alone: one column of half the view, and the hint where its first side trip will open', () => {
  const l = layoutCanvas([root('app.go')], 'app.go', FRAME, OPEN, false);
  assert.equal(l.cols, 2);
  assert.deepEqual(l.boxes.get(rootKey('app.go')), { x: 24, y: 0, w: HALF, h: 900, lane: 0, span: 1 });
  assert.deepEqual(l.ghost, { x: 24 + HALF + 24, y: 0, w: HALF, h: 900, lane: 0, span: 1 });
  assert.equal(l.lanes, 1);
  assert.deepEqual(l.sizer, { width: 1220, height: 900 });
});

test('a tree: the first trip from a pane continues its lane, each later one takes the next lane down, and a pane spans what grew from it', () => {
  // app.go > a > b
  //            > c
  //        > d
  const tree = root('app.go', [pane('a', 'home'), pane('b', 'a'), pane('c', 'a'), pane('d', 'home')]);
  const l = layoutCanvas([tree], 'app.go', FRAME, OPEN, false);
  const at = (k: string) => l.boxes.get(k)!;
  const col = (n: number) => 24 + n * (HALF + 24);
  assert.deepEqual(at(rootKey('app.go')), { x: col(0), y: 0, w: HALF, h: 3 * 900 + 2 * 24, lane: 0, span: 3 });
  assert.deepEqual(at('a'), { x: col(1), y: 0, w: HALF, h: 900 * 2 + 24, lane: 0, span: 2 });
  assert.deepEqual([at('b').x, at('b').lane, at('c').x, at('c').lane, at('c').y], [col(2), 0, col(2), 1, 924]);
  assert.deepEqual([at('d').x, at('d').lane, at('d').y], [col(1), 2, 2 * 924]);
  assert.equal(l.ghost, undefined, 'no hint once something is open');
  assert.equal(l.lanes, 3);
  // A line to each trip across the gutter on its own lane; a fork's also runs down the gutter from the trip before it.
  assert.deepEqual(l.links.map((x) => x.to), ['a', 'b', 'c', 'd']);
  assert.equal(l.links[1]!.d, `M${col(1) + HALF} 17H${col(2)}`);
  assert.equal(l.links[2]!.d, `M${col(1) + HALF} ${924 + 17}H${col(2)}M${col(1) + HALF + 12} 17V${924 + 17}`);
  assert.equal(tallyOf([tree]), '3 lines of inquiry');
  assert.equal(fromLabel(tree, tree.panes[1]!), 'from a');
  assert.equal(fromLabel(tree, tree.panes[0]!), 'from app.go');
  assert.deepEqual(subtreeOf(tree.panes, 'a').map((p) => p.id), ['a', 'b', 'c']);
});

test('trees stand one below the other, and the trail bar follows the tree of the lane in view', () => {
  const roots = [root('a.go', [pane('p1', 'home'), pane('p2', 'home')]), root('b.go', [pane('p3', 'home')])];
  const l = layoutCanvas(roots, 'b.go', FRAME, OPEN, false);
  assert.deepEqual([l.boxes.get(rootKey('b.go'))!.lane, l.boxes.get('p3')!.lane, l.lanes], [2, 2, 3]);
  assert.equal(tallyOf(roots), '3 lines of inquiry in 2 files');
  assert.deepEqual(journeyOf(roots, l, 1, 'b.go')!.line.map((p) => p.id), ['p2']);
  assert.equal(journeyOf(roots, l, 2, 'a.go')!.root.id, 'b.go');
});

test('a pane is half, two thirds or all of the view, and never so wide that the one before it is out of sight', () => {
  const widths = [1, 4 / 3, 2].map((w) => layoutCanvas([root('app.go', [], w)], 'app.go', FRAME, OPEN, false).boxes.get(rootKey('app.go'))!.w);
  assert.deepEqual(widths, [HALF, Math.round(610 * 4 / 3) - 24, Math.round(1220 * 0.9) - 24]);
  assert.deepEqual([nextWidth(1), nextWidth(4 / 3), nextWidth(2)], [4 / 3, 2, 1]);
  // A laptop panel, the outline open: one column, and a tenth of your place stays in sight beside a side trip.
  const narrow = { width: 1210, height: 800 };
  const l = layoutCanvas([root('app.go', [pane('a', 'home')])], 'app.go', narrow, dockOf(1210, true, false), false);
  assert.equal(l.cols, 1);
  const [home, trip] = [l.boxes.get(rootKey('app.go'))!, l.boxes.get('a')!];
  const x = restOf(trip, l.viewWidth);
  assert.equal(trip.x + trip.w - x, l.viewWidth, 'the trip rests against the right edge of the view');
  assert.equal(home.x + home.w - x, Math.round((1210 - 280) * 0.1));
});

test('the map scales the whole plane to fit, never above 60%, and centres it', () => {
  const tree = root('app.go', [pane('a', 'home'), pane('b', 'a'), pane('c', 'a'), pane('d', 'home')]);
  const l = layoutCanvas([tree], 'app.go', FRAME, OPEN, true);
  const fit = l.map!;
  assert.ok(fit.scale < 0.6 && fit.scale > 0.05);
  const right = Math.max(...[...l.boxes.values()].map((b) => b.x + b.w)) + 24;
  assert.ok(right * fit.scale <= 1220 - 40 + 0.5 && l.height * fit.scale <= 900 - 40 + 0.5, 'it fits inside its margins');
  assert.deepEqual([Math.round(l.sizer.width), Math.round(l.sizer.height)], [1220, 900], 'the map is no larger than the view');
  assert.equal(fit.left, Math.round((1220 - right * fit.scale) / 2));
  // A lone small tree is not blown up past 60%.
  assert.equal(layoutCanvas([root('app.go')], 'app.go', FRAME, OPEN, true).map!.scale, 0.6);
});

test('the view comes to rest on a pane, and settles on a lane when a scroll ends', () => {
  const tree = root('app.go', [pane('a', 'home'), pane('b', 'a'), pane('c', 'home')]);
  const l = layoutCanvas([tree], 'app.go', FRAME, OPEN, false);
  const [a, b, c] = (['a', 'b', 'c'] as const).map((k) => l.boxes.get(k)!) as [Box, Box, Box];
  // Revealed, a pane not wholly in sight moves the view until its right edge is at the view's.
  assert.deepEqual(revealOf(b, l, { x: 0, y: 0, lane: 0 }, false), { x: restOf(b, 1220), y: 0, lane: 0 });
  assert.deepEqual(revealOf(a, l, { x: 0, y: 0, lane: 0 }, false), { x: 0, y: 0, lane: 0 }, 'one in sight leaves the view');
  assert.deepEqual(revealOf(a, l, { x: 0, y: 0, lane: 0 }, true), { x: restOf(a, 1220), y: 0, lane: 0 }, 'at rest regardless');
  // Your place spans both lanes: it is on the lane in view. c is on its own.
  assert.equal(revealOf(l.boxes.get(rootKey('app.go'))!, l, { x: 0, y: 924, lane: 1 }, false).lane, 1);
  assert.deepEqual(revealOf(c, l, { x: 0, y: 0, lane: 0 }, false).lane, 1);
  // A short move goes on to the next rest in its direction; a long one to the nearest; down past half a lane, the next lane.
  // Your place and a rest at 0, both of them in view; b rests further on.
  assert.deepEqual([restOf(a, 1220), restOf(b, 1220)], [0, 610]);
  assert.deepEqual(snapOf(l, { x: 60, y: 0 }, { x: 0, y: 0 }, HALF), { x: 610, y: 0, lane: 0 });
  assert.deepEqual(snapOf(l, { x: 550, y: 0 }, { x: 610, y: 0 }, HALF), { x: 0, y: 0, lane: 0 });
  assert.deepEqual(snapOf(l, { x: 400, y: 0 }, { x: 0, y: 0 }, HALF), { x: 610, y: 0, lane: 0 }, 'past half a pane: the nearest');
  assert.deepEqual(snapOf(l, { x: 5, y: 0 }, { x: 0, y: 0 }, HALF), { x: 0, y: 0, lane: 0 });
  assert.deepEqual(snapOf(l, { x: 0, y: 200 }, { x: 0, y: 0 }, HALF), { x: 0, y: 0, lane: 0 }, 'a small move down springs back');
  assert.equal(snapOf(l, { x: 0, y: 600 }, { x: 0, y: 0 }, HALF).lane, 1);
  assert.equal(snapOf(l, { x: 0, y: 5000 }, { x: 0, y: 0 }, HALF).lane, 1, 'never past the last lane');
  // J and K: the box on that lane nearest across. Your place spans both lanes, and is nearest from it.
  assert.equal(nearestOn(l, 1, l.boxes.get(rootKey('app.go'))!), rootKey('app.go'));
  assert.equal(nearestOn(l, 1, a), 'c');
  assert.equal(nearestOn(l, 3, a), undefined);
  assert.ok(covers(a, 0) && !covers(a, 1));
  assert.equal(inSight(b, 0, 1220), false);
  assert.equal(inSight(b, restOf(b, 1220), 1220), true);
});

test('a file opened from the outline is returned to, takes over a root nothing was opened from, or starts a tree of its own', () => {
  const lone = [root('a.go')];
  assert.deepEqual(rootsWith(lone, 'a.go', 'b.go').map((r) => r.id), ['b.go'], 'walking the files leaves no trail');
  const busy = [root('a.go', [pane('p1', 'home')])];
  assert.deepEqual(rootsWith(busy, 'a.go', 'b.go').map((r) => r.id), ['a.go', 'b.go']);
  const two = rootsWith(busy, 'a.go', 'b.go');
  assert.deepEqual(rootsWith(two, 'b.go', 'a.go').map((r) => r.id), ['a.go', 'b.go'], 'an open file is returned to');
  assert.deepEqual(rootsWith(two, 'a.go', 'c.go', new Set(['b.go', 'c.go'])).map((r) => r.id), ['b.go', 'c.go'], 'a file gone from the change goes, with its trips');
  assert.deepEqual(rootsWith([], '', 'a.go').map((r) => r.id), ['a.go']);
});

test('a panel starts a tree of its own, just below the tree you were in, and neither kind takes over the other', () => {
  const ask: PaneTarget = { kind: 'inquiry', id: 'q1', title: 'How it expires' };
  const id = panelRootId(ask);
  assert.equal(id, '/inquiry/q1');
  assert.ok(!isFileRoot(id) && isFileRoot('a.go'), 'no path begins with a slash');
  const files = [root('a.go'), root('b.go')];
  assert.deepEqual(rootsWith(files, 'a.go', id, undefined, ask).map((r) => r.id), ['a.go', id, 'b.go'], 'just below the tree you were in');
  assert.deepEqual(rootsWith(files, '', id, undefined, ask).map((r) => r.id), ['a.go', 'b.go', id], 'last, when that is not known');
  const withPanel = rootsWith(files, 'a.go', id, undefined, ask);
  assert.equal(withPanel[1]!.panel, ask);
  assert.deepEqual(rootsWith(withPanel, id, 'c.go').map((r) => r.id), ['a.go', id, 'b.go', 'c.go'], 'a file never takes over a panel');
  assert.deepEqual(rootsWith([root('a.go')], 'a.go', id, undefined, ask).map((r) => r.id), ['a.go', id], 'nor a panel a file');
  assert.deepEqual(rootsWith(withPanel, 'a.go', 'b.go', new Set(['b.go'])).map((r) => r.id), [id, 'b.go'], 'a panel stays when files leave the change');
  // Named by the address alone (a reload), a line of inquiry's tree is put back from its id.
  assert.deepEqual(rootsWith(files, 'b.go', id).at(-1)!.panel, { kind: 'inquiry', id: 'q1', title: '' });
  assert.equal(tallyOf(withPanel), '0 lines of inquiry in 3 trees');
});

test("a panel's tree is kept in the record, by its id, and put back whatever the change shows", () => {
  const ask: PaneTarget = { kind: 'inquiry', id: 'q1', title: 'How it expires' };
  const roots: CanvasRoot[] = [root('a.go'), { id: '/inquiry/q1', panel: ask, width: 2, panes: [pane('p1', 'home')] }];
  const doc = canvasRecord(roots, { place: '/inquiry/q1', file: 'a.go', unit: 'a.go#A', focus: 'p1', mode: 'outline' });
  assert.deepEqual(doc.roots, [{ path: 'a.go', width: 1, unit: 'a.go#A' }, { id: '/inquiry/q1', panel: ask, width: 2 }]);
  assert.deepEqual([doc.version, doc.place, doc.panes[0]!.root], [3, '/inquiry/q1', '/inquiry/q1']);
  const back = fromRecord(doc, new Set(['a.go']));
  assert.deepEqual([back.place, back.file, back.focus, back.roots.map((r) => `${r.id} ${r.panes.length}`)], ['/inquiry/q1', 'a.go', 'p1', ['a.go 0', '/inquiry/q1 1']]);
  assert.deepEqual(back.roots[1]!.panel, ask);
  const none = fromRecord(doc, new Set());
  assert.deepEqual([none.place, none.file, none.roots.length], ['/inquiry/q1', undefined, 1]);
});

test('the canvas is kept as its record, and what is put back of it is what the change still shows', () => {
  const roots: CanvasRoot[] = [{ id: 'a.go', width: 2, unit: 'a.go#Old', panes: [pane('p1', 'home'), pane('p2', 'p1', 4 / 3)] }, root('b.go', [pane('p3', 'home')])];
  const doc = canvasRecord(roots, { place: 'b.go', file: 'b.go', unit: 'b.go#Serve', focus: 'p3', mode: 'files' });
  assert.deepEqual(doc.roots, [{ path: 'a.go', width: 2, unit: 'a.go#Old' }, { path: 'b.go', width: 1, unit: 'b.go#Serve' }]);
  assert.deepEqual(doc.panes.map((p) => `${p.root} ${p.id} from ${p.from} ${p.width}`), ['a.go p1 from home 1', `a.go p2 from p1 ${4 / 3}`, 'b.go p3 from home 1']);
  assert.deepEqual([doc.place, doc.focus, doc.mode], ['b.go', 'p3', 'files']);
  assert.equal(canvasRecord(roots, { place: 'b.go', focus: 'out', mode: 'outline' }).focus, 'home', 'the outline is no pane');

  const back = fromRecord(doc, new Set(['a.go', 'b.go']));
  assert.deepEqual([back.place, back.focus, back.roots.map((r) => `${r.id} ${r.panes.length} ${r.unit}`)], ['b.go', 'p3', ['a.go 2 a.go#Old', 'b.go 1 b.go#Serve']]);
  // b.go left the change: its tree goes, your place moves to the first that is left, and the focus with it.
  const left = fromRecord(doc, new Set(['a.go']));
  assert.deepEqual([left.place, left.focus, left.roots.length], ['a.go', 'home', 1]);
});

test('what a close says it did', () => {
  assert.equal(closedInWords(3, 0), 'Closed 3 panes: that line of inquiry, from there on.');
  assert.equal(closedInWords(1, 2), 'Closed 1 pane. The 2 panes opened from it stay: hold Shift to close those too.');
  assert.equal(closedInWords(1, 1), 'Closed 1 pane. The pane opened from it stays: hold Shift to close that too.');
  assert.equal(closedInWords(1, 0), 'Closed 1 pane.');
  assert.equal(closedTreeInWords('certificate.go', 1, false), 'Closed certificate.go and its 1 side trip.');
  assert.equal(closedTreeInWords('statestore.go', 0, true), 'statestore.go stays: it is your place.');
  assert.equal(closedTreeInWords('statestore.go', 2, true), 'Closed 2 side trips. statestore.go stays: it is your place.');
});
