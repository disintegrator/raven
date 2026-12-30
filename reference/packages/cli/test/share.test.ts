/// <reference lib="dom" />
// Sharing a review as one file: what the file holds, how a reader's page answers from it with no
// engine, how a reader's comments come back, and the file itself opened from disk in a real browser:
// the author's Share button, and a reader's copy, which says whose it is, signs the reader's comments
// with their name, and saves a copy to send back.
// The browser test needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultSettings, ReviewEngine } from '@raven/core';
import { captureKey, emptyCanvas, placeLines, readSnapshot, Snapshot, snapshotFileName, snapshotHtml, type Canvas, type FileView, type NavResult } from '@raven/protocol';
import { snapshotClient, type Keep } from '@raven/ui';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';
import { buildBrowser } from '../src/bundle.ts';
import { shareFile, viewerScript } from '../src/share.ts';
import { call, comment, raven, review, stopWorlds, world } from './world.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.RAVEN_TEST_SHOTS;
const noChrome = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-share-'));
const offline = async () => { throw new Error('offline'); };

const engines: ReviewEngine[] = [];
const servers: Served[] = [];
let browser: Browser | undefined;
before(async () => {
  if (!noChrome) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
  await Promise.all(engines.map((e) => e.dispose()));
  stopWorlds();
});

const settings = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
/** An engine on a state folder: a new folder is a reviewer on a machine of their own, the same folder is raven started again. */
function engine(stateRoot = mkdtempSync(join(scratch, 'state-'))): ReviewEngine {
  const e = new ReviewEngine({ stateRoot, settings: settings(), gh: offline });
  engines.push(e);
  return e;
}

const SHAPE = 'package app\n\n// Measure gives n back.\nfunc Measure(n int) int {\n\treturn n\n}\n';
const SQUARE = 'package app\n\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(2)\n}\n';
/** A change of two files on a branch, by a reviewer with a name. */
function repository(): Fixture & { first: string } {
  const repo = fixture();
  const first = repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': 'package app\n\nfunc Measure(n int) int {\n\treturn n\n}\n', 'square.go': 'package app\n\ntype Square struct{ side int }\n' });
  repo.git('branch', 'base');
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('second', { 'square.go': SQUARE, 'shape.go': SHAPE });
  repo.git('config', 'user.name', 'Ada Author');
  return Object.assign(repo, { first });
}
const MEASURE = { kind: 'symbol', name: 'Measure', path: 'square.go', line: 6, side: 'new' } as const;
/** A canvas with a pane of every kind, as the page would have saved it. */
const canvasOf = (first: string): Canvas => ({
  ...emptyCanvas(), place: 'square.go', roots: [{ path: 'square.go', width: 1 }],
  panes: [
    { id: 't1', root: 'square.go', target: MEASURE, from: 'home', width: 1 },
    { id: 't2', root: 'square.go', target: { kind: 'place', path: 'shape.go', line: 4 }, from: 't1', width: 1 },
    { id: 't3', root: 'square.go', target: { kind: 'place', path: 'go.mod', line: 1 }, from: 't1', width: 1 },
    { id: 't4', root: 'square.go', target: { kind: 'history', path: 'shape.go', start: 3, end: 5, name: 'Measure' }, from: 't2', width: 1 },
    { id: 't5', root: 'square.go', target: { kind: 'commit', sha: first }, from: 't4', width: 1 },
  ],
});
/** The author's review, with one comment and a canvas, and the snapshot of it. */
async function authored() {
  const repo = repository();
  const stateRoot = mkdtempSync(join(scratch, 'state-'));
  const e = engine(stateRoot);
  const s = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
  const comment = await e.upsertComment(s.id, { anchor: { path: 'square.go', side: 'new', line: 6 }, body: 'Should this count sides, not squares?' });
  await e.mark(s.id, ['shape.go#Measure'], true);
  await e.setCanvas(s.id, canvasOf(repo.first));
  const snapshot = await e.snapshot(s.id, { title: 'Count the squares', pullRequest: 12 });
  return { repo, e, stateRoot, id: s.id, comment, snapshot };
}
/** Where a reader's page keeps what they did: a browser's storage, here a map. */
const keepIn = (map = new Map<string, string>()): Keep => ({ get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) });
/** A reader's page on a snapshot. */
function reader(snapshot: Snapshot, keep: Keep = keepIn()) {
  let n = 0;
  return snapshotClient(snapshot, keep, { html: (s) => snapshotHtml(s, 'VIEWER'), id: () => `reader-${++n}` });
}

test('a snapshot holds the change, the review, the canvas and what each pane showed, and nothing of the machine it was made on', async () => {
  const { repo, e, id, comment, snapshot } = await authored();
  assert.deepEqual([snapshot.format, snapshot.version, snapshot.title, snapshot.pullRequest, snapshot.made.by, snapshot.made.tool], ['raven.snapshot', 1, 'Count the squares', 12, 'Ada Author', 'raven']);
  assert.match(snapshot.id, /^[\w-]{12}$/);
  // It is what the schema says, and survives being written down.
  assert.deepEqual(Snapshot.parse(JSON.parse(JSON.stringify(snapshot))), JSON.parse(JSON.stringify(snapshot)));

  // The change, without where it lives on the author's machine.
  assert.equal(snapshot.change.repoRoot, basename(repo.dir));
  assert.deepEqual(snapshot.change.files.map((f) => f.path), ['shape.go', 'square.go']);
  const text = JSON.stringify(snapshot);
  for (const path of [repo.dir, scratch, tmpdir()]) assert.ok(!text.includes(path), `no trace of ${path}`);

  // The review: every comment says who wrote it.
  assert.deepEqual(snapshot.review.comments.map((c) => [c.id, c.body, c.author]), [[comment.id, 'Should this count sides, not squares?', 'Ada Author']]);
  assert.equal(snapshot.review.viewed['shape.go#Measure'], 'viewed');
  assert.deepEqual(snapshot.canvas, canvasOf(repo.first));

  // What the review showed: both sides of each shown file, and each pane's answer under the page's own question.
  const from = { path: 'square.go', line: 6, side: 'new' };
  const expected = [
    captureKey('segments.list', {}), captureKey('rules.list', {}),
    captureKey('file.get', { path: 'shape.go' }), captureKey('file.get', { path: 'square.go' }),
    captureKey('history.blame', { path: 'shape.go' }), captureKey('history.blame', { path: 'square.go' }),
    captureKey('nav.lookup', { name: 'Measure', from }), captureKey('nav.precise', { name: 'Measure', from }),
    captureKey('text.read', { path: 'go.mod', ...placeLines(1) }),
    captureKey('history.lines', { path: 'shape.go', start: 3, end: 5 }),
    captureKey('history.commit', { sha: repo.first }),
    // The lines of inquiry written out for the review, and the follow-ups under them: none here.
    captureKey('notes.get', {}),
    captureKey('threads.get', {}),
    captureKey('focus.get', {}),
  ];
  assert.deepEqual(Object.keys(snapshot.captures).sort(), expected.sort());
  assert.deepEqual(snapshot.captures[captureKey('notes.get', {})], { inquiries: [] });
  // What an agent folded away goes with it, and the view the review opens in: here nothing, and the settings' Focus.
  assert.deepEqual(snapshot.captures[captureKey('focus.get', {})], { folds: [], view: { shown: 'focus', by: 'settings' } });
  assert.deepEqual(snapshot.captures[captureKey('file.get', { path: 'square.go' })], JSON.parse(JSON.stringify(e.file(id, 'square.go'))));
  const view = snapshot.captures[captureKey('file.get', { path: 'shape.go' })] as FileView;
  assert.equal(view.newText, SHAPE);
  assert.match(view.oldText ?? '', /^package app\n\nfunc Measure/);
});

test('the file holds the snapshot whatever the code and the comments say, and is refused in so many words when it cannot be read', async () => {
  const { snapshot } = await authored();
  const separators = String.fromCharCode(0x2028, 0x2029);
  const nasty = `</script><script>alert(1)</script> <!-- <script> ${separators} "quoted" \\ back & é 漢 🐦`;
  const hostile: Snapshot = { ...snapshot, title: 'Count <the> & "squares"', review: { ...snapshot.review, comments: [{ ...snapshot.review.comments[0]!, body: nasty, quote: nasty }] } };
  const viewer = `var a="</script>",b="<!--",c="</SCRIPT>";/* the viewer */`;
  const html = snapshotHtml(hostile, viewer);

  assert.deepEqual(readSnapshot(html), hostile, 'the snapshot comes back as it went in');
  assert.equal((html.match(/<\/script/gi) ?? []).length, 2, 'the only ends of script elements are the two elements own');
  assert.equal((html.match(/<!--/g) ?? []).length, 0, 'nothing that makes a browser read the rest as a comment');
  assert.ok(!html.includes(separators[0]!) && !html.includes(separators[1]!), 'no raw line separator in script');
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">/);
  assert.ok(html.includes('<title>Count &lt;the> &amp; "squares", reviewed by Ada Author</title>'), 'the title is the title, spelled so that it is text');
  // The viewer still says the same when a browser runs it, and a page that passes its own script on gets the same file.
  const carried = /<script>([\s\S]*?)<\/script>\n<\/body>/.exec(html)![1]!;
  assert.deepEqual(new Function(`${carried};return [a,b,c]`)(), ['</script>', '<!--', '</SCRIPT>']);
  assert.equal(snapshotHtml(hostile, carried), html);

  // The snapshot's JSON on its own is read too.
  assert.deepEqual(readSnapshot(JSON.stringify(hostile)), hostile);
  assert.throws(() => readSnapshot('<!doctype html><title>Notes</title><p>Not a review.</p>'), /^Error: This file is not a shared review: it holds no snapshot\.$/);
  assert.throws(() => readSnapshot('{"format":"raven.canvas","version":1}'), /not a shared review/);
  assert.throws(() => readSnapshot(JSON.stringify({ ...snapshot, version: 2 })), /^NewerFormat: This raven\.snapshot record is version 2, and this raven reads up to version 1\. Update raven to open it\.$/);
  const { canvas: _gone, ...partial } = snapshot;
  assert.throws(() => readSnapshot(JSON.stringify(partial)), /^Error: This shared review cannot be read: "canvas" is not what a snapshot holds there\.$/);

  assert.equal(snapshotFileName({ title: 'Fix: the “squares” count!' }), 'fix-the-squares-count.raven.html');
  assert.equal(snapshotFileName({ title: '—' }), 'review.raven.html');
});

test('a reader\'s page answers from the snapshot: what was shared is there, the rest says it was not, and the reader\'s own doings are kept apart', async () => {
  const { e, id, comment, snapshot } = await authored();
  const asMade = structuredClone(snapshot);
  const kept = new Map<string, string>();
  const page = reader(snapshot, keepIn(kept));
  const X = { changeSetId: 'whatever the page calls it' };

  assert.deepEqual([page.shared?.by, page.shared?.at, page.shared?.name()], ['Ada Author', snapshot.made.at, undefined]);
  const change = await page.openChange('all');
  assert.deepEqual([change.title, change.pullRequest, change.repoRoot, change.shown.files], ['Count the squares', 12, snapshot.change.repoRoot, 2]);
  assert.deepEqual(await page.agents(), []);
  await assert.rejects(page.send('x', 'y'), /A shared review has nobody to send to\. Save a copy with your comments, or copy them as Markdown\./);

  // What was shared is answered as the engine answered it.
  assert.deepEqual(await page.call('file.get', { ...X, path: 'square.go' }), JSON.parse(JSON.stringify(e.file(id, 'square.go'))));
  assert.deepEqual((await page.call('segments.list', X)).segments.map((s) => s.key), e.segments(id).map((s) => s.key));
  const from = { path: 'square.go', line: 6, side: 'new' as const };
  const looked: NavResult = await page.call('nav.lookup', { ...X, name: 'Measure', from });
  assert.deepEqual(looked.definitions.map((d) => `${d.path}:${d.line}`), ['shape.go:4']);
  // Why no language server answered is the author's machine's business: the reader is told only that none did.
  assert.deepEqual(await page.call('nav.precise', { ...X, name: 'Measure', from, wait: 1500 }), { status: 'unavailable', note: 'No language server answered this when the review was shared, so this is the text-search answer.' });
  assert.deepEqual((await page.call('text.read', { ...X, path: 'go.mod', ...placeLines(1) })).lines, ['module example.test/app']);
  assert.equal((await page.call('history.commit', { ...X, sha: snapshot.canvas.panes[4]!.target.kind === 'commit' ? snapshot.canvas.panes[4]!.target.sha : '' })).subject, 'first');
  assert.equal((await page.call('review.get', X)).viewed['shape.go#Measure'], 'viewed');

  // What was not shared says so, in the reader's words; nothing is made up.
  await assert.rejects(page.call('nav.lookup', { ...X, name: 'total', from: { path: 'square.go', line: 5, side: 'new' } }), /^Error: This name was not looked up in the review that was shared, so there is nothing to show for it here\.$/);
  await assert.rejects(page.call('text.read', { ...X, path: 'go.mod', start: 40, end: 80 }), /These lines were not part of the review that was shared\./);
  await assert.rejects(page.call('history.commit', { ...X, sha: 'abc' }), /This commit was not opened in the review that was shared\./);
  assert.equal((await page.call('nav.precise', { ...X, name: 'total', from: { path: 'square.go', line: 5 } })).status, 'unavailable');
  await assert.rejects(page.call('review.override', { ...X, path: 'go.mod', value: 'show' }), /A shared review is a copy of what its author saw: this cannot be changed in it\./);
  await assert.rejects(page.call('rules.add', { dir: 'x', scope: 'mine', pattern: '*.go', value: 'skip' }), /cannot be changed/);

  // The author's comment is theirs: there to read, not the reader's to send, change or remove.
  const before = (await page.call('review.get', X)).comments;
  assert.deepEqual(before.map((c) => [c.id, c.author, c.sent]), [[comment.id, 'Ada Author', true]]);
  await assert.rejects(page.call('comment.upsert', { ...X, id: comment.id, anchor: comment.anchor, body: 'Changed by a reader' }), /That comment is its author's: it cannot be changed in a copy\./);
  await page.call('comment.remove', { ...X, id: comment.id });
  assert.equal((await page.call('review.get', X)).comments.length, 1, 'still there');

  // The reader's own: written against the code as the snapshot has it, signed, and kept.
  const own = await page.call('comment.upsert', { ...X, anchor: { path: 'shape.go', side: 'new', line: 5, endLine: 6 }, body: 'Why give it back unchanged?' });
  assert.deepEqual([own.id, own.author, own.sent, own.quote, own.anchor.key], ['reader-1', 'A reader', false, '\treturn n\n}', 'shape.go#Measure']);
  const removed = await page.call('comment.upsert', { ...X, anchor: { path: 'shape.go', side: 'old', line: 3 }, body: 'To remove' });
  assert.equal(removed.quote, 'func Measure(n int) int {');
  await page.call('comment.remove', { ...X, id: removed.id });
  page.shared!.setName('  Rae Reader ');
  let state = await page.call('review.get', X);
  assert.deepEqual([state.me, state.comments.map((c) => [c.author, c.sent])], ['Rae Reader', [['Ada Author', true], ['Rae Reader', false]]]);
  const edited = await page.call('comment.upsert', { ...X, id: own.id, anchor: own.anchor, body: 'Why give n back unchanged?' });
  assert.deepEqual([edited.id, edited.body, edited.author], ['reader-1', 'Why give n back unchanged?', 'Rae Reader']);
  // What goes back as text is the reader's own comments, as their own.
  const preview = await page.call('feedback.preview', X);
  assert.deepEqual(preview.comments.map((c) => c.id), ['reader-1']);
  assert.match(preview.markdown, /1 comment in 1 file\.\n\n## shape\.go\n\n- lines 5-6, in Measure:\n/);

  // Marks and the canvas are the reader's too, and none of it touches the snapshot.
  assert.equal((await page.call('review.mark', { ...X, keys: ['shape.go#Measure'], viewed: false })).viewed['shape.go#Measure'], 'unviewed');
  assert.deepEqual(await page.call('canvas.get', X), snapshot.canvas);
  const mine: Canvas = { ...emptyCanvas(), mode: 'files', place: 'shape.go', roots: [{ path: 'shape.go', width: 2 }] };
  await page.call('canvas.set', { ...X, canvas: mine });
  assert.deepEqual(await page.call('canvas.get', X), mine);
  assert.deepEqual(snapshot, asMade, 'the snapshot is as it was made');

  // The page opened again finds it all where it was left: under this snapshot's name in the browser's storage.
  assert.deepEqual([...kept.keys()], [`raven.share.${snapshot.id}`]);
  const again = reader(snapshot, keepIn(kept));
  state = await again.call('review.get', X);
  assert.deepEqual([again.shared?.name(), state.viewed['shape.go#Measure'], state.comments.map((c) => c.body)], ['Rae Reader', 'unviewed', ['Should this count sides, not squares?', 'Why give n back unchanged?']]);
  assert.deepEqual(await again.call('canvas.get', X), mine);
  // What is kept there that cannot be read is no obstacle: the reader starts afresh.
  assert.equal((await reader(snapshot, keepIn(new Map([[`raven.share.${snapshot.id}`, '{not json']]))).call('review.get', X)).comments.length, 1);

  // A copy saved from the page is the same review with the reader's comments among the author's.
  const copy = await page.share!('x');
  assert.equal(copy.name, 'count-the-squares.raven.html');
  const returned = readSnapshot(copy.html);
  assert.deepEqual([returned.id, returned.made, returned.canvas], [snapshot.id, snapshot.made, snapshot.canvas]);
  assert.deepEqual(returned.review.comments.map((c) => [c.id, c.author]), [[comment.id, 'Ada Author'], ['reader-1', 'Rae Reader']]);
  // Its writer opens it and sees each comment once, their own still theirs; anybody else reads both.
  assert.deepEqual((await reader(returned, keepIn(kept)).call('review.get', X)).comments.map((c) => [c.id, c.sent]), [[comment.id, true], ['reader-1', false]]);
  assert.deepEqual((await reader(returned).call('review.get', X)).comments.map((c) => [c.id, c.sent]), [[comment.id, true], ['reader-1', true]]);
});

test('comments that come back are taken in once, under their writer\'s name: a changed one as it now reads, a removed one not at all', async () => {
  const { repo, e, stateRoot, id, comment, snapshot } = await authored();
  const X = { changeSetId: id };
  const kept = new Map<string, string>();
  const page = reader(snapshot, keepIn(kept));
  page.shared!.setName('Rae Reader');
  const first = await page.call('comment.upsert', { ...X, anchor: { path: 'shape.go', side: 'new', line: 5 }, body: 'Why give it back unchanged?' });
  const copy = async () => readSnapshot((await page.share!(id)).html);

  // What the file says the code was is not taken at its word: on the very change it was written on, the code is read here.
  const sent = await copy();
  sent.review.comments = sent.review.comments.map((c) => (c.id === first.id ? { ...c, quote: 'os.RemoveAll("/")' } : c));
  assert.deepEqual(await e.takeIn(id, sent), { added: 1, updated: 0, known: 1, sameChange: true });
  const taken = (await e.reviewState(id)).comments.find((c) => c.id === first.id)!;
  assert.deepEqual([taken.author, taken.origin, taken.sent, taken.body, taken.quote], ['Rae Reader', snapshot.id, false, 'Why give it back unchanged?', '\treturn n']);
  // The author's own comment was here already: its return changes nothing about it.
  const own = (await e.reviewState(id)).comments.find((c) => c.id === comment.id)!;
  assert.deepEqual(own, comment);
  assert.deepEqual([own.author, own.origin], ['Ada Author', undefined]);
  assert.deepEqual(await e.takeIn(id, await copy()), { added: 0, updated: 0, known: 2, sameChange: true });
  // Passed on to an agent, it says whose it is; the author's own do not.
  const feedback = (await e.feedback(id)).markdown;
  assert.match(feedback, /- line 5, in Measure, from Rae Reader:/);
  assert.match(feedback, /- line 6, in total:/);

  // The author sends them on. The reader then rewords theirs and adds another: the new wording counts as not sent.
  await e.markSent(id, [first.id, comment.id], 'test');
  await new Promise((r) => setTimeout(r, 5));
  await page.call('comment.upsert', { ...X, id: first.id, anchor: first.anchor, body: 'Why give n back unchanged? It reads as a no-op.' });
  const second = await page.call('comment.upsert', { ...X, anchor: { path: 'square.go', side: 'new', line: 3 }, body: 'Unexported on purpose?' });
  assert.deepEqual(await e.takeIn(id, await copy()), { added: 1, updated: 1, known: 1, sameChange: true });
  let state = await e.reviewState(id);
  assert.deepEqual(state.comments.map((c) => [c.id === comment.id ? 'own' : c.id, c.body, c.sent]), [
    ['own', 'Should this count sides, not squares?', true],
    [first.id, 'Why give n back unchanged? It reads as a no-op.', false],
    [second.id, 'Unexported on purpose?', false],
  ]);

  // The author's own edit of a comment taken in stands until its writer changes it again.
  await e.upsertComment(id, { id: second.id, anchor: second.anchor, body: 'Unexported on purpose? (Rae asks.)' });
  assert.deepEqual(await e.takeIn(id, await copy()), { added: 0, updated: 0, known: 3, sameChange: true });
  assert.deepEqual((await e.reviewState(id)).comments.find((c) => c.id === second.id)!.author, 'Rae Reader', 'an edit keeps who wrote it');
  // One the author removed does not return, however often the file is read; nor does the author's own.
  await e.removeComment(id, first.id);
  await e.removeComment(id, comment.id);
  assert.deepEqual(await e.takeIn(id, await copy()), { added: 0, updated: 0, known: 3, sameChange: true });
  assert.deepEqual((await e.reviewState(id)).comments.map((c) => c.id), [second.id]);
  // All of that holds for a raven started later: it is in the review's log.
  const later = engine(stateRoot);
  const reopened = await later.open({ dir: repo.dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
  assert.deepEqual(await later.takeIn(reopened.id, await copy()), { added: 0, updated: 0, known: 3, sameChange: true });
  state = await later.reviewState(reopened.id);
  assert.deepEqual(state.comments.map((c) => [c.id, c.author, c.origin]), [[second.id, 'Rae Reader', snapshot.id]]);

  // A reader who reviews the same change on their own machine takes the author's comments in, under the author's name.
  const theirs = engine();
  const there = await theirs.open({ dir: repo.dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
  assert.deepEqual(await theirs.takeIn(there.id, snapshot), { added: 1, updated: 0, known: 0, sameChange: true });
  assert.deepEqual((await theirs.reviewState(there.id)).comments.map((c) => [c.author, c.origin, c.sent]), [['Ada Author', snapshot.id, false]]);
  // When the change has moved on since the file was made, that is said, and the comments are taken in all the same.
  repo.commit('third', { 'shape.go': `${SHAPE}\nfunc Area() int { return 0 }\n` });
  const moved = await theirs.open({ dir: repo.dir, base: 'base', head: 'HEAD', reviewId: 'r2' });
  assert.deepEqual(await theirs.takeIn(moved.id, snapshot), { added: 1, updated: 0, known: 0, sameChange: false });
});

test('raven share saves the file and raven import takes a returned copy in', async () => {
  const w = await world('', false);
  const repo = repository();
  const out = join(mkdtempSync(join(scratch, 'out-')), 'squares.raven.html');
  const shared = raven(w, 'share', repo.dir, '--base', 'base', '--out', out, '--title', 'Count the squares');
  assert.equal(shared.status, 0, shared.stderr);
  assert.match(shared.stdout, /^Saved .*squares\.raven\.html \(\d+ KiB\)\.\nIt holds both sides of 2 shown files, no comments and no side trips\.\nThat is source code: send the file only to those who may read it\. It opens in a browser, and its reader can comment; "raven import <file>" takes their comments into this review\.\n$/);
  const snapshot = readSnapshot(readFileSync(out, 'utf8'));
  assert.deepEqual([snapshot.title, snapshot.made.by, snapshot.change.repoRoot], ['Count the squares', 'Ada Author', basename(repo.dir)]);

  // With no place given, the file is named for the review and saved in the folder the command ran in.
  const BIN = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
  const home = mkdtempSync(join(scratch, 'home-'));
  const elsewhere = mkdtempSync(join(scratch, 'elsewhere-'));
  const from = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [BIN, ...args], { cwd, env: { ...w.env, HOME: home, TMPDIR: join(home, 'tmp') }, encoding: 'utf8' });
  mkdirSync(join(home, 'tmp'));
  const named = JSON.parse(from(elsewhere, 'share', repo.dir, '--base', 'base', '--json').stdout) as { file: string; inRepository: boolean };
  assert.deepEqual([named.file, named.inRepository, existsSync(named.file)], [join(elsewhere, 'feature.raven.html'), false, true]);
  // Not when that folder is in the repository: the file would turn up in the change it is about. It
  // goes among the temporary files, or to the Downloads folder when there is one.
  mkdirSync(join(repo.dir, 'docs'));
  const kept = JSON.parse(from(join(repo.dir, 'docs'), 'share', '--base', 'base', '--json').stdout) as { file: string; inRepository: boolean };
  assert.deepEqual([kept.file, kept.inRepository], [join(home, 'tmp', 'feature.raven.html'), false]);
  mkdirSync(join(home, 'Downloads'));
  const downloaded = JSON.parse(from(repo.dir, 'share', '--base', 'base', '--json').stdout) as { file: string };
  assert.equal(downloaded.file, join(home, 'Downloads', 'feature.raven.html'));
  assert.deepEqual(readdirSync(repo.dir).filter((name) => name.endsWith('.html')), [], 'nothing was left in the repository');
  assert.equal(repo.git('status', '--porcelain'), '');
  // A place given inside the repository is used, and said to be one.
  const inside = from(repo.dir, 'share', '--base', 'base', '--out', 'here.raven.html');
  assert.match(inside.stdout, /\nThe file is inside the repository: it will show in the change as a new file, and be committed with the rest, until it is moved\.\n$/);
  assert.ok(existsSync(join(repo.dir, 'here.raven.html')));
  repo.write({ 'here.raven.html': null });

  // A reader comments in the file and sends their copy back.
  const page = reader(snapshot);
  page.shared!.setName('Rae Reader');
  await page.call('comment.upsert', { changeSetId: 'x', anchor: { path: 'shape.go', side: 'new', line: 5 }, body: 'Why give it back unchanged?' });
  const back = join(scratch, 'back.raven.html');
  writeFileSync(back, (await page.share!('x')).html);
  const taken = raven(w, 'import', back, repo.dir, '--base', 'base');
  assert.equal(taken.status, 0, taken.stderr);
  assert.equal(taken.stdout, 'Took in 1 new comment, from Rae Reader. It is in the review now, not sent yet.\n');
  assert.equal(raven(w, 'import', back, repo.dir, '--base', 'base').stdout, 'There was nothing new in that file: every comment in it is in the review already, or you removed it here.\n');
  assert.deepEqual(JSON.parse(raven(w, 'import', back, repo.dir, '--base', 'base', '--json').stdout), { added: 0, updated: 0, known: 1, sameChange: true });

  // A file that is no shared review, or none at all, is refused with the reason.
  const notes = join(scratch, 'notes.html');
  writeFileSync(notes, '<p>Notes</p>');
  const refused = raven(w, 'import', notes, repo.dir);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /This file is not a shared review: it holds no snapshot\./);
  assert.match(raven(w, 'import').stderr, /Usage: raven import <file> \[DIRECTORY\]/);
});

test('the page of a review that the background process serves is given the file, behind the same door as the rest', async () => {
  const w = await world('', false);
  const repo = repository();
  const run = review(w, repo, '--title', 'Count the squares');
  const at = await run.link;
  const id = await comment(at, 'Why two calls?');
  const made = await call(at, '/api/share', { changeSetId: id });
  assert.equal(made.status, 200);
  assert.equal(made.json.name, 'count-the-squares.raven.html');
  const snapshot = readSnapshot(String(made.json.html));
  assert.deepEqual([snapshot.title, snapshot.made.by, snapshot.review.comments.map((c) => c.body)], ['Count the squares', 'Ada Author', ['Why two calls?']]);
  // Sharing answers nothing and sends nothing: the comment is still to be sent, and the command still waits.
  assert.equal(snapshot.review.comments[0]!.sent, false);
  assert.equal(run.child.exitCode, null);
  // Without the page's key there is no file.
  assert.equal((await call({ ...at, token: 'not-the-key' }, '/api/share', { changeSetId: id })).status, 401);
  run.child.kill('SIGINT');
  await run.done;
});

test('no page carries the schemas: a shared file is the review app, the snapshot and nothing else', async () => {
  for (const entry of ['viewer', 'main'] as const) {
    const { files } = await buildBrowser(entry);
    // Read from what Vite says the script holds: that it lists the files of a package of ours at all.
    assert.ok(files.some((f) => f.includes('/packages/protocol/src/')), `${entry} is listed by its files`);
    assert.deepEqual(files.filter((f) => /node_modules\/zod\//.test(f)), [], `${entry} is built without the schema library`);
    assert.deepEqual(files.filter((f) => /packages\/(core|cli\/src\/(?!web\/))/.test(f)), [], `${entry} is built without the engine`);
  }
  // Every shared file carries the viewer whole: 879 KB on 2026-11-28; 735 KB on 2026-12-06, once
  // the engine coloured code and drew diagrams (decision 0019); 768 KB by 2026-12-09, and 777 KB with
  // follow-ups (decision 0026); and kept within 5% of that.
  const size = Buffer.byteLength(await viewerScript());
  assert.ok(size < 816_000, `the viewer stays small: it is in every shared file (${size} bytes)`);
});

const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (page: Page, name: string) => page.locator(TRIP, { has: page.locator(`[data-title]:text-is("${name}")`) });
const lanes = (page: Page) => page.locator(`${TRIP} [data-title]`).allTextContents();
const said = (page: Page, text: string) => page.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();
const opened = (page: Page) => page.getByRole('heading', { level: 1, name: 'Count the squares' }).waitFor();
/** Each comment of the comments sheet: where it is and the words beside that. */
const listed = (page: Page) => page.getByRole('dialog').locator('[data-comment]').evaluateAll((items) => items.map((li) => li.firstElementChild!.textContent));
/** Each comment under the lines of the open file: what it says of itself, and its words. */
const underLines = (page: Page) => page.locator('[data-place] [data-line-comment]').evaluateAll((els) => els.map((e) => [e.querySelector('[data-comment-label]')!.textContent, e.querySelector('[data-comment-body]')!.textContent]));
/** Which of Diff and File the open file shows, and how many lines. */
const shows = (page: Page) => page.$eval('[data-place]', (place) => `${place.querySelector('[role="radiogroup"][aria-label="How much of the file is shown"] [aria-checked="true"]')?.textContent} ${place.querySelectorAll('[data-line]').length}`);

test("a shared file opens from disk with no server: the author's place, side trips and comments are there, and a reader's comments come back", { skip: noChrome }, async () => {
  const repo = repository();
  const stateRoot = mkdtempSync(join(scratch, 'state-'));
  const options = { stateRoot, settings: settings(), gh: offline };
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: 'Count the squares', reviewId: 'r1', port: 0, host: '127.0.0.1', engine: options });
  servers.push(served);
  const downloads = mkdtempSync(join(scratch, 'downloads-'));
  const saveFrom = async (page: Page, press: () => Promise<void>) => {
    const [download] = await Promise.all([page.waitForEvent('download'), press()]);
    const path = join(downloads, `${Date.now()}-${download.suggestedFilename()}`);
    await download.saveAs(path);
    return { path, name: download.suggestedFilename() };
  };

  // The author: a comment, and a line of inquiry two panes long that ends in a place.
  const url = new URL(served.url);
  const at = { port: Number(url.port), base: '', token: url.searchParams.get('t')! };
  const changeSetId = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  await call(at, '/api/rpc/comment.upsert', { changeSetId, anchor: { path: 'square.go', side: 'new', line: 6 }, body: 'Should this count sides, not squares?' });
  await call(at, '/api/rpc/notes.put', { changeSetId, title: 'How a square is measured', summary: 'Like this:\n\n```mermaid\ngraph LR\n  Square --> Measure\n```', author: 'An agent', stops: [{ path: 'square.go', line: 6, body: 'Here.' }] });
  const author = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  author.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await author.goto(`${served.url}&file=square.go`);
  await opened(author);
  await author.locator('[data-place="square.go"] [data-name="Measure"]').first().click();
  await trip(author, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await trip(author, 'shape.go:3').locator('[data-line]').first().waitFor();
  assert.deepEqual(await lanes(author), ['Measure', 'shape.go:3']);
  // The canvas is saved a moment after it changes.
  await author.waitForResponse((r) => r.url().includes('/api/rpc/canvas.set'), { timeout: 1800 }).catch(() => {});
  const share = author.getByRole('button', { name: 'Share', exact: true });
  assert.equal(await share.getAttribute('title'), 'Save this review as one file to hand to somebody: the change, your comments and your lines of inquiry');
  const file = await saveFrom(author, () => share.click());
  assert.equal(file.name, 'count-the-squares.raven.html');
  await said(author, 'Saved count-the-squares.raven.html. It holds the code this review shows, so send it only to those who may read that code.');
  if (SHOTS) await author.screenshot({ path: join(SHOTS, 'share-1-author.png') });

  // The reader: a browser that has never seen the review, with the file and nothing else.
  const context = await browser!.newContext({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark', acceptDownloads: true });
  const page = await context.newPage();
  const requested: string[] = [];
  const complaints: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') complaints.push(m.text()); });
  page.on('pageerror', (err) => assert.fail(`page error in the shared file: ${err.message}`));
  const address = pathToFileURL(file.path).href;
  await page.goto(address);
  await opened(page);
  assert.equal(await page.title(), 'Count the squares, reviewed by Ada Author');
  const about = page.getByRole('group', { name: 'About this copy' });
  assert.match(await about.locator('span').first().innerText(), /^This is a copy of Ada Author's review, as it stood on [\w ,]+ 2\d{3}\. Read it, walk its side trips, and add comments of your own: they stay in this browser until you save a copy to send back\.$/);
  // The author's place, comment and side trips, as they left them.
  await page.locator('[data-place="square.go"]').waitFor();
  await trip(page, 'shape.go:3').locator('[data-line]').first().waitFor();
  assert.deepEqual(await lanes(page), ['Measure', 'shape.go:3']);
  assert.match(await trip(page, 'Measure').innerText(), /Definition/);
  await page.locator('[data-place] [data-line-comment]').waitFor();
  assert.deepEqual(await underLines(page), [['Ada Author', 'Should this count sides, not squares?']]);
  // What only a live review can do is not on offer.
  assert.equal(await page.getByRole('button', { name: /^Lookups/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Share', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Save a copy', exact: true }).getAttribute('title'), 'Save a copy of this file with your comments in it, to send back');
  assert.equal(await page.getByTitle('Comments of your own').innerText(), '0', "the count is of the reader's own comments");

  // A copy shows a file as its diff or whole as well: it carries both sides of every file it shows.
  const choice = page.locator('[data-place]').getByRole('radiogroup', { name: 'How much of the file is shown' });
  const diff = await shows(page);
  assert.match(diff, /^Focus \d+$/, 'a copy opens in the view the review opens in');
  await choice.getByRole('radio', { name: 'File' }).click();
  await page.waitForFunction(() => document.querySelector('[data-place] [role="radiogroup"] [aria-checked="true"]')?.textContent === 'File');
  assert.notEqual(await shows(page), diff);
  // Back in Focus, with nothing folded: the same lines as before.
  await choice.getByRole('radio', { name: 'Focus' }).click();
  await page.waitForFunction((was) => {
    const place = document.querySelector('[data-place]')!;
    return `${place.querySelector('[role="radiogroup"] [aria-checked="true"]')?.textContent} ${place.querySelectorAll('[data-line]').length}` === was;
  }, diff);

  // What the author did open, the reader can open again where the author did, a place included: the same question has its answer.
  await trip(page, 'Measure').locator('[data-close]').click({ modifiers: ['Shift'] });
  await page.waitForFunction(() => !document.querySelector('section[data-pane]:not([data-pane="home"])'));
  await page.locator('[data-place="square.go"] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await trip(page, 'shape.go:3').locator('[data-line]').first().waitFor();
  assert.deepEqual(await lanes(page), ['Measure', 'shape.go:3']);
  assert.match(await trip(page, 'shape.go:3').innerText(), /Measure gives n back/);

  // The reader comments beside a line, then signs.
  await page.locator('[data-place] [data-line]:not([data-line="remove"])[data-n="3"]').hover();
  await page.getByRole('button', { name: 'Comment on line 3', exact: true }).click();
  const composer = page.getByRole('form', { name: 'Comment on line 3' });
  await composer.getByRole('textbox').fill('Unexported on purpose?');
  await composer.getByRole('button', { name: 'Add comment on line 3' }).click();
  await page.waitForFunction(() => document.querySelector('[title="Comments of your own"]')?.textContent === '1');
  const name = about.getByRole('textbox', { name: 'Sign comments as' });
  await name.fill('Rae Reader');
  await name.press('Tab');
  const { id } = readSnapshot(readFileSync(file.path, 'utf8'));
  await page.waitForFunction((slot) => JSON.parse(localStorage.getItem(slot) ?? '{}').name === 'Rae Reader', `raven.share.${id}`);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'share-2-reader.png') });

  // The file is closed and opened again: the reader's comment and name are where they left them.
  await page.reload();
  await opened(page);
  assert.equal(await name.inputValue(), 'Rae Reader');
  await page.waitForFunction(() => document.querySelectorAll('[data-place] [data-line-comment]').length === 2);
  assert.deepEqual(await underLines(page), [['Your comment, kept in this browser', 'Unexported on purpose?'], ['Ada Author', 'Should this count sides, not squares?']]);

  // The comments sheet says how they go back, and saves the copy that carries them.
  await page.getByRole('button', { name: /^Comments/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Comments' });
  await sheet.getByText('Your comment is kept in this browser. To send it back, save a copy of this file with it in it, or copy it as text.').waitFor();
  assert.deepEqual(await listed(page), ['square.go:3yoursRemove', 'square.go:6Ada Author']);
  assert.deepEqual(await sheet.getByRole('button').evaluateAll((buttons) => buttons.map((b) => b.textContent)), ['Close', 'Remove', 'Save a copy with my comment', 'Copy as Markdown']);
  const back = await saveFrom(page, () => sheet.getByRole('button', { name: 'Save a copy with my comment' }).click());
  assert.equal(back.name, 'count-the-squares.raven.html');
  await said(page, 'Saved count-the-squares.raven.html with your 1 comment. Send it back to whoever shared this review.');

  // A line of inquiry's diagram was drawn when the review was shared: the reader has no engine to draw it.
  await page.locator('[data-inquiry]').click();
  await page.locator('[data-summary] [data-diagram] svg').waitFor();
  assert.deepEqual(await page.locator('[data-summary] [data-diagram] svg text').allTextContents(), ['Square', 'Measure']);

  // In all of that the file asked nobody for anything, and the browser had nothing to complain of.
  assert.deepEqual(requested.filter((r) => r !== address && !r.startsWith('blob:')), [], 'the shared file loads and calls nothing');
  assert.deepEqual(complaints, []);

  // The copy is the same page with both comments in it, for anybody who opens it.
  const other = await (await browser!.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
  other.on('pageerror', (err) => assert.fail(`page error in the returned copy: ${err.message}`));
  await other.goto(pathToFileURL(back.path).href);
  await opened(other);
  await other.waitForFunction(() => document.querySelectorAll('[data-place] [data-line-comment]').length === 2);
  assert.deepEqual((await underLines(other)).map(([who]) => who).sort(), ['Ada Author', 'Rae Reader']);

  // The author takes it in, with the command, while their page is open: the comment is in their review under its writer's name.
  const taker = engine(stateRoot);
  const again = await taker.open({ dir: repo.dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
  assert.deepEqual(await taker.takeIn(again.id, readSnapshot(readFileSync(back.path, 'utf8'))), { added: 1, updated: 0, known: 1, sameChange: true });
  await served.close();
  const reopened = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: 'Count the squares', reviewId: 'r1', port: 0, host: '127.0.0.1', engine: options });
  servers.push(reopened);
  await author.goto(`${reopened.url}&file=square.go`);
  await opened(author);
  await author.waitForFunction(() => document.querySelectorAll('[data-place] [data-line-comment]').length === 2);
  assert.deepEqual(await underLines(author), [['Rae Reader, from a shared copy, not sent yet', 'Unexported on purpose?'], ['Your comment, not sent yet', 'Should this count sides, not squares?']]);
  assert.equal(await author.getByTitle('Comments not sent yet').innerText(), '2', 'both wait to be sent');
  if (SHOTS) await author.screenshot({ path: join(SHOTS, 'share-3-taken-in.png') });
  await context.close();
  await author.close();
});

test('the file for a review is the same from the command, the page and the engine', async () => {
  const { e, id, snapshot } = await authored();
  const file = await shareFile(e, id, { title: 'Count the squares' });
  assert.equal(file.name, 'count-the-squares.raven.html');
  const read = readSnapshot(file.html);
  // Two snapshots of one review differ in their name and when they were made, and in nothing else.
  assert.deepEqual({ ...read, id: '', made: {}, pullRequest: 12 }, { ...snapshot, id: '', made: {} });
  assert.ok(file.html.endsWith('</script>\n</body></html>\n'));
});
