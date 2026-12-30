// The records raven keeps: each says what it is and which version, old ones are brought up to date,
// and one from a newer raven is neither read nor written over.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { type Canvas, captureKey, emptyCanvas, versionOf } from '@raven/protocol';
import { ReviewEngine } from '../src/index.ts';
import { ReviewStore } from '../src/review/store.ts';
import { fixture } from './fixture.ts';

const scratch = () => mkdtempSync(join(tmpdir(), 'raven-records-'));
const engines: ReviewEngine[] = [];
const engine = (stateRoot: string) => {
  const e = new ReviewEngine({ stateRoot });
  engines.push(e);
  return e;
};
after(() => Promise.all(engines.map((e) => e.dispose())));

const GO = 'package app\n\nfunc A() {\n\treturn\n}\n\nfunc B() {}\n';
function repository() {
  const repo = fixture();
  repo.commit('base', { 'app.go': 'package app\n' });
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('change', { 'app.go': GO, 'b.go': 'package app\n\nfunc C() {}\n' });
  return repo;
}
const lines = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

test('a new review log says what it is before anything else', async () => {
  const repo = repository();
  const state = scratch();
  const e = engine(state);
  const s = await e.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'one' });
  await e.mark(s.id, ['app.go#A'], true);
  await e.mark(s.id, ['app.go#B'], true);
  const file = new ReviewStore((await import('../src/git/repo.ts').then((m) => m.openRepo(repo.dir))).commonDir, 'one', state).file;
  const log = lines(file);
  assert.deepEqual(log[0], { format: 'raven.review', version: 1 });
  assert.deepEqual(log.slice(1).map((l) => [l.t, l.key]), [['viewed', 'app.go#A'], ['viewed', 'app.go#B']]);
  // Read again by another engine: the header is not an event.
  const again = engine(state);
  const s2 = await again.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'one' });
  const viewed = (await again.reviewState(s2.id)).viewed;
  assert.deepEqual([viewed['app.go#A'], viewed['app.go#B'], viewed['b.go#C']], ['viewed', 'viewed', 'unviewed']);
});

test('a log from before logs had versions is brought up to date, and where the reviewer was becomes the canvas', async () => {
  const repo = repository();
  const state = scratch();
  const store = new ReviewStore((await import('../src/git/repo.ts').then((m) => m.openRepo(repo.dir))).commonDir, 'old', state);
  // As raven wrote it before: no first line saying what it is, and the reviewer's place among the events.
  const before = [
    { t: 'viewed', at: '2026-11-20T10:00:00.000Z', key: 'app.go#A', fingerprint: 'not-the-current-one' },
    { t: 'position', at: '2026-11-20T10:00:01.000Z', position: { mode: 'guided', path: 'app.go' } },
    { t: 'comment', at: '2026-11-20T10:00:02.000Z', id: 'c1', anchor: { path: 'app.go', side: 'new', line: 4, key: 'app.go#A' }, body: 'Why?', quote: '\treturn' },
    { t: 'position', at: '2026-11-20T10:00:03.000Z', position: { mode: 'classic', path: 'b.go', key: 'b.go#C' } },
    { t: 'sent', at: '2026-11-20T10:00:04.000Z', ids: ['c1'], sink: 'paseo-agent:x' },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n';
  mkdirSync(dirname(store.file), { recursive: true });
  writeFileSync(store.file, before);

  const e = engine(state);
  const s = await e.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'old' });
  const review = await e.reviewState(s.id);
  // Nothing the reviewer did is lost.
  assert.equal(review.viewed['app.go#A'], 'changed');
  assert.deepEqual(review.comments.map((c) => [c.id, c.body, c.sent, c.at]), [['c1', 'Why?', true, '2026-11-20T10:00:02.000Z']]);
  // Their place, the last one, is the canvas now.
  assert.deepEqual(await e.canvas(s.id), { format: 'raven.canvas', version: 3, mode: 'files', place: 'b.go', focus: 'home', roots: [{ path: 'b.go', width: 1, unit: 'b.go#C' }], panes: [] });
  // The log says what it is, holds every other event as it was, and the file as it was is kept beside it.
  const log = lines(store.file);
  assert.deepEqual(log[0], { format: 'raven.review', version: 1 });
  assert.deepEqual(log.slice(1).map((l) => l.t), ['viewed', 'comment', 'sent']);
  assert.equal(readFileSync(`${store.file}.v0.bak`, 'utf8'), before);
  // Done once: opened again, nothing is rewritten, and a canvas changed since is not put back.
  const moved: Canvas = { ...emptyCanvas(), place: 'app.go', roots: [{ path: 'app.go', width: 2 }] };
  await e.setCanvas(s.id, moved);
  const later = engine(state);
  const s2 = await later.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'old' });
  assert.deepEqual(await later.canvas(s2.id), moved);
  assert.equal(lines(store.file).length, 4);
});

test('a record from a newer raven is refused in words, and is not written over', async () => {
  const repo = repository();
  const state = scratch();
  const store = new ReviewStore((await import('../src/git/repo.ts').then((m) => m.openRepo(repo.dir))).commonDir, 'newer', state);
  mkdirSync(dirname(store.file), { recursive: true });
  const future = `${JSON.stringify({ format: 'raven.review', version: 2 })}\n${JSON.stringify({ t: 'something-new', at: 'x' })}\n`;
  writeFileSync(store.file, future);
  const e = engine(state);
  await assert.rejects(e.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'newer' }), /This raven\.review record is version 2, and this raven reads up to version 1\. Update raven to open it\./);
  assert.equal(readFileSync(store.file, 'utf8'), future);
  assert.ok(!existsSync(`${store.file}.v0.bak`));

  // The same for a canvas: it is not read, so the page that asked keeps its own and saves nothing over it.
  const ok = new ReviewStore(store.file, 'canvas', state);
  mkdirSync(dirname(ok.canvasFile), { recursive: true });
  writeFileSync(ok.canvasFile, JSON.stringify({ format: 'raven.canvas', version: 9, lanes: [] }));
  await assert.rejects(ok.canvas(), /raven\.canvas record is version 9/);
  // What is not a canvas at all is as good as none.
  writeFileSync(ok.canvasFile, '{ "format": "something else" }');
  assert.deepEqual(await ok.canvas(), emptyCanvas());
  writeFileSync(ok.canvasFile, 'not json');
  assert.deepEqual(await ok.canvas(), emptyCanvas());
  assert.equal(versionOf({ format: 'raven.canvas', version: 1 }, 'raven.canvas', 1), 1);
  assert.equal(versionOf({ version: 1 }, 'raven.canvas', 1), undefined);
});

test('the canvas is kept with the review, whichever host draws it', async () => {
  const repo = repository();
  const state = scratch();
  const e = engine(state);
  const s = await e.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'lanes' });
  assert.deepEqual(await e.canvas(s.id), emptyCanvas());
  const canvas: Canvas = {
    format: 'raven.canvas', version: 1, mode: 'outline', place: 'app.go', focus: 'p2',
    roots: [{ path: 'app.go', width: 1, unit: 'app.go#A' }, { path: 'b.go', width: 2 }],
    panes: [
      { id: 'p1', root: 'app.go', target: { kind: 'symbol', name: 'B', path: 'app.go', line: 7, col: 5 }, from: 'home', width: 1 },
      { id: 'p2', root: 'app.go', target: { kind: 'place', path: 'b.go', line: 3 }, from: 'p1', width: 4 / 3, section: 'references' },
      { id: 'p3', root: 'b.go', target: { kind: 'history', path: 'b.go', start: 3, end: 3, name: 'C' }, from: 'home', width: 1 },
    ],
  };
  await e.setCanvas(s.id, canvas);
  // Another engine, as another host or the same one after a restart; and the other scope of the same review.
  const other = engine(state);
  const s2 = await other.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'lanes' });
  assert.deepEqual(await other.canvas(s2.id), canvas);
});

test('a change has the same key on every machine, and comments say who wrote them', async () => {
  const repo = repository();
  const elsewhere = join(scratch(), 'clone');
  repo.git('clone', '--quiet', repo.dir, elsewhere);
  const a = engine(scratch());
  const b = engine(scratch());
  const here = await a.open({ dir: repo.dir, base: 'main', head: 'feature' });
  const there = await b.open({ dir: elsewhere, base: 'origin/main', head: 'feature' });
  assert.equal(here.key, there.key, 'the same change in two folders');
  assert.notEqual(here.id, there.id);
  assert.match(here.key, /^[0-9a-f]{16}$/);

  // Signed with the name git signs commits with here, when there is one.
  const unsigned = await a.upsertComment(here.id, { anchor: { path: 'app.go', side: 'new', line: 4 }, body: 'No name yet.' });
  assert.equal(unsigned.author, undefined);
  repo.git('config', 'user.name', 'Ada Lovelace');
  const signedBy = engine(scratch());
  const s = await signedBy.open({ dir: repo.dir, base: 'main', head: 'feature' });
  assert.equal((await signedBy.reviewState(s.id)).me, 'Ada Lovelace');
  const mine = await signedBy.upsertComment(s.id, { anchor: { path: 'app.go', side: 'new', line: 4 }, body: 'Mine.' });
  assert.equal(mine.author, 'Ada Lovelace');
  // An edit keeps the author; comments that came back with a shared review keep theirs, and say where from.
  const edited = await signedBy.upsertComment(s.id, { id: mine.id, anchor: mine.anchor, body: 'Mine, edited.' });
  assert.deepEqual([edited.author, edited.body], ['Ada Lovelace', 'Mine, edited.']);
  const theirs = { id: 'from-grace', anchor: { path: 'b.go', side: 'new' as const, line: 3 }, body: 'What calls this?', quote: 'func C() {}', at: '2026-11-27T09:00:00.000Z', sent: false, author: 'Grace' };
  const snapshot = { ...(await signedBy.snapshot(s.id)), id: 'snap-1' };
  snapshot.review.comments.push(theirs);
  assert.deepEqual(await signedBy.takeIn(s.id, snapshot), { added: 1, updated: 0, known: 1, sameChange: true });
  assert.deepEqual(await signedBy.takeIn(s.id, snapshot), { added: 0, updated: 0, known: 2, sameChange: true }, 'taken in once');
  const all = (await signedBy.reviewState(s.id)).comments;
  assert.deepEqual(all.map((c) => [c.author, c.origin, c.sent]), [['Ada Lovelace', undefined, false], ['Grace', 'snap-1', false]]);
  // Passed on to an agent, somebody else's comment says whose it is.
  const { markdown } = await signedBy.feedback(s.id);
  assert.match(markdown, /- line 4, in A:\n\n {2}```\n {2}\treturn\n {2}```\n\n {2}Mine, edited\./);
  assert.match(markdown, /- line 3, from Grace:/);
});

test('an answer is kept in a snapshot under what was asked, not under how', () => {
  assert.equal(captureKey('file.get', { changeSetId: 'abc', path: 'a.go' }), 'file.get {"path":"a.go"}');
  assert.equal(captureKey('nav.precise', { changeSetId: 'x', wait: 1500, name: 'A', from: { path: 'a.go', line: 3, col: 5 } }), captureKey('nav.precise', { from: { col: 5, line: 3, path: 'a.go' }, name: 'A', changeSetId: 'y', wait: 20000 }));
  assert.equal(captureKey('rules.list', { dir: '/home/ada/code/app' }), 'rules.list {}');
  assert.notEqual(captureKey('text.read', { path: 'a.go', start: 1, end: 40 }), captureKey('text.read', { path: 'a.go', start: 2, end: 40 }));
});

test('a comment counts as sent only as it was sent: not one changed on disk, or here and not yet written', async () => {
  const root = scratch();
  const open = () => new ReviewStore('/x/repo/.git', 'branch-x', root);
  const store = open();
  const write = (on: ReviewStore, body: string, id?: string) => on.upsertComment({ ...(id ? { id } : {}), anchor: { path: 'a.go', side: 'new', line: 1 }, body, quote: '' });
  const [a, b, c] = [await write(store, 'a'), await write(store, 'b'), await write(store, 'c')];
  // Another process changes one, which this one does not know of.
  await write(open(), 'a, changed there', a.id);
  // This one changes another as the first are marked.
  const changing = write(store, 'b, changed here', b.id);
  assert.deepEqual(await store.markSentAs([a, b, c], 'test'), [c.id]);
  await changing;
  const now = async (s: ReviewStore) => (await s.state([])).comments.map((x) => [x.body, x.sent]);
  const want = [['a, changed there', false], ['b, changed here', false], ['c', true]];
  assert.deepEqual(await now(store), want, 'and what the other changed is known from then on');
  assert.deepEqual(await now(open()), want);
});
