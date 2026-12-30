// `raven share` and `raven import` as commands, on repositories made for it.
//   RAVEN_BIN=out/raven bun test ./share/e2e.ts
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Json, checkout, clean, comment, EMAIL, env, git, held, home, host, ok, put, raven, review, rewritten, run, trash } from './scene.ts';

setDefaultTimeout(60_000);
afterAll(clean);

const A = 'a.go#A';
/** A review with one comment of its own, shared. */
function shared() {
  const c = checkout();
  host(c, [comment('a.go', 4, 'Why new?', A)]);
  const file = join(c.dir, 'review.html');
  const record = JSON.parse(ok(['share', '--repo', c.repo, '--state', c.state, '--out', file, '--json']));
  return { ...c, file, record };
}
type Shared = ReturnType<typeof shared>;
/** What Rae's page would put into a copy. */
const reader = (id: string, body: string, more: Json = {}) => ({
  id: `r0011223344556677.aa.${id}`, revision: 1, anchor: { unit: 'page.html#', path: 'page.html', side: 'head', lines: { start: 1, end: 1 }, quote: 'made up' },
  body, sent: false, outdated: false, at_ms: 7, author: 'Rae Reader', ...more,
});
const copy = (s: Shared, name: string, ...comments: Json[]) => rewritten(s.file, join(s.dir, name), (d) => { d.review.comments.push(...comments); d.id = name; d.copied_by = 'Rae Reader'; });
const take = (s: { repo: string; state: string }, file: string) => run(['import', file, '--repo', s.repo, '--state', s.state, '--json']);
const took = (s: { repo: string; state: string }, file: string): Json => { const r = take(s, file); if (r.code !== 0) throw new Error(r.err); return JSON.parse(r.out); };
const refused = (s: { repo: string; state: string }, file: string) => { const r = take(s, file); expect(r.code).toBe(1); expect(r.out).toBe(''); expect(r.err).toMatch(/^raven: .{10,}\.\n$/); return r.err; };

test('a file holds the review and what it is about, and nothing of the machine', () => {
  const s = shared();
  const html = readFileSync(s.file, 'utf8');
  expect(s.record).toMatchObject({ file: s.file, bytes: Buffer.byteLength(html), files: 2, skipped: 1, comments: 1, questions: 0 });
  expect(html.match(/id="raven-data"/g)).toHaveLength(1);
  expect(html).not.toContain('<!--raven:data-->');
  // The change's own markup is text in it.
  expect(html).not.toContain('document.title = "owned"</script>');
  for (const secret of [trash, home, EMAIL, 'not-in-the-change']) expect(html).not.toContain(secret);
  expect(statSync(s.file).mode & 0o077).toBe(0);
  const d = held(s.file);
  expect(d).toMatchObject({ format: 'raven.share', version: 1, by: 'Ada', title: 'widgets: main' });
  expect(d.change.root).toBe('widgets');
  expect(d.change.review_id).toBe(d.key);
  expect(d.key).toMatch(/^[0-9a-f]{32}$/);
  expect(d.contents.map((f: Json) => f.path)).toEqual(['a.go', 'page.html']);
  expect(d.contents[1].head).toContain('</script><script>');
  expect(d.review.comments[0]).toMatchObject({ id: `${d.key}.c1`, author: 'Ada', body: 'Why new?' });
  expect(d.review.outgoing).toEqual([]);
  // Another file of the same review is another file, and says where it belongs.
  ok(['share', s.repo, '--state', s.state, '--out', s.file, '--title', 'Widgets\n v2']);
  const again = held(s.file);
  expect(again.key).toBe(d.key);
  expect(again.id).not.toBe(d.id);
  expect(again.title).toBe('Widgets v2');
});

test('panels that were open are answered in it, and unsaved words are not in it', () => {
  const c = checkout();
  const from = { path: 'a.go', side: 'head', line: 3, column: 5 };
  host(c, [
    () => ({ type: 'save_page', page: JSON.stringify({ version: 1, drafts: [{ text: 'half a thought' }], asked: 3, asked_for: [
      { type: 'look_up', snapshot_id: 'older', from, name: 'A' },
      { type: 'read_lines', snapshot_id: 'older', path: 'b.go', side: null, start: 1, end: 3 },
      { type: 'delete', id: 'c1', revision: 1 }, { type: 'read_lines', snapshot_id: 'x', path: '../../etc/passwd', side: null, start: 1, end: 3 }, { type: 'nonsense' },
    ] }) }),
  ]);
  const file = join(c.dir, 'r.html');
  ok(['share', c.repo, '--state', c.state, '--out', file]);
  const d = held(file);
  expect(JSON.stringify(d)).not.toContain('half a thought');
  expect(JSON.parse(d.page).version).toBe(1);
  const looked = d.known.find((k: Json) => JSON.parse(k.asked).type === 'look_up');
  expect(JSON.parse(looked.asked).snapshot_id).toBe('');
  expect(looked.answer.places[0].place).toMatchObject({ path: 'a.go', line: 3 });
  expect(d.excerpts.map((e: Json) => e.path)).toEqual(['b.go']);
  expect(d.excerpts[0].lines).toEqual(['package a', '', 'func B() {']);
});

test('a name that a language server was asked about is asked again, and its answer goes along', () => {
  const c = checkout();
  put(c.repo, 'fake.toml', '');
  const config = join(c.dir, 'servers.toml');
  writeFileSync(config, `[lsp.servers.fake]\nlanguages = ["go"]\nroots = ["fake.toml"]\ncommand = [${JSON.stringify(process.execPath)}, ${JSON.stringify(join(import.meta.dir, '../nav/server.ts'))}]\n`);
  const before = { config: env.RAVEN_CONFIG, lsp: env.RAVEN_LSP };
  Object.assign(env, { RAVEN_CONFIG: config, RAVEN_LSP: 'on' });
  try {
    host(c, [() => ({ type: 'save_page', page: JSON.stringify({ asked_for: [{ type: 'look_up_precisely', snapshot_id: 'x', from: { path: 'a.go', side: 'head', line: 3, column: 5 }, name: 'A' }] }) })]);
    const file = join(c.dir, 'r.html');
    ok(['share', c.repo, '--state', c.state, '--out', file]);
    const [, live] = host(c, [(snapshot_id) => ({ type: 'share', snapshot_id })]);
    for (const d of [held(file), JSON.parse(live.data)]) {
      const { answer } = d.known.find((k: Json) => k.asked.includes('look_up_precisely'));
      expect(answer.precise.type).toBe('found');
      expect(answer.precise.result.references.map((p: Json) => p.place.path)).toContain('b.go');
      expect(JSON.stringify(d)).not.toContain(c.dir);
    }
  } finally {
    env.RAVEN_LSP = before.lsp;
    if (before.config === undefined) delete env.RAVEN_CONFIG; else env.RAVEN_CONFIG = before.config;
  }
});

test('an agent’s explanation is in it as it is drawn, with the code its notes are about', () => {
  const c = checkout();
  host(c, [(snapshot_id) => ({ type: 'put_inquiry', snapshot_id, title: 'How it fits', summary: 'Calls `A`:\n\n```mermaid\nflowchart LR\n  B --> A\n```\n', numbered: true, stops: [
    { path: 'b.go', lines: { start: 3, end: 5 }, body: 'The *only* caller.' }, { path: 'a.go', lines: { start: 4, end: 4 }, body: 'Here.' },
  ] })], true);
  const file = join(c.dir, 'r.html');
  ok(['share', c.repo, '--state', c.state, '--out', file]);
  const d = held(file);
  expect(d.review.inquiries[0]).toMatchObject({ title: 'How it fits', numbered: true });
  const asked = d.known.map((k: Json) => JSON.parse(k.asked));
  expect(asked.filter((a: Json) => a.type === 'render').map((a: Json) => a.text)).toEqual([expect.stringContaining('Calls `A`')]);
  expect(asked.filter((a: Json) => a.type === 'draw')).toHaveLength(1);
  expect(d.known.find((k: Json) => k.asked.includes('"draw"')).answer.diagram.shapes.length).toBeGreaterThan(3);
  expect(d.known.find((k: Json) => k.asked.includes('"blame"')).answer.blame.commits[0]).toMatchObject({ author: 'Ada', subject: 'one' });
  expect(d.excerpts).toHaveLength(1);
  expect(d.excerpts[0].lines).toContain('func B() {');
});

test('where it is saved: here, never inside the repository, and never over another file', () => {
  const s = shared();
  const said = ok(['share', s.repo, '--state', s.state], s.dir);
  expect(said).toContain(join(s.dir, 'widgets-main.raven.html'));
  expect(said).toContain('That is source code');
  expect(ok(['share', '--state', s.state, s.repo], s.dir)).toContain('widgets-main-2.raven.html');
  mkdirSync(join(home, 'Downloads'), { recursive: true });
  expect(ok(['share', '--state', s.state], s.repo)).toContain(join(home, 'Downloads/widgets-main.raven.html'));
  expect(git(s.repo, 'status', '--porcelain')).not.toContain('raven');
  expect(run(['share', s.repo, '--state', s.state, '--out', join(s.dir, 'no/such/r.html')]).code).toBe(1);
  expect(run(['share', s.dir, '--state', s.state]).code).toBe(1);
});

test('a reader’s comments come in once, under their name, with the code as it is here', () => {
  const s = shared();
  const back = copy(s, 'back.html', reader('1', 'Look at <b>this</b>'));
  expect(took(s, back)).toMatchObject({ added: 1, changed: 0, own: 1, already: 0, authors: ['Rae Reader'], moved_on: false, unplaced: 0 });
  const [mine, theirs] = review(s).comments;
  expect(mine).toMatchObject({ id: 'c1', body: 'Why new?' });
  expect(mine.author).toBeUndefined();
  expect(theirs).toMatchObject({ id: 'c2', author: 'Rae Reader', body: 'Look at <b>this</b>', sent: false, outdated: false });
  // The file's word for what the code says isn't taken.
  expect(theirs.anchor.quote).toContain('</script><script>');
  const before = readFileSync(execFileSync('find', [s.state, '-name', 'review.json']).toString().trim());
  expect(took(s, back)).toMatchObject({ added: 0, changed: 0, already: 1, own: 1 });
  expect(readFileSync(execFileSync('find', [s.state, '-name', 'review.json']).toString().trim()).equals(before)).toBe(true);
  const plain = ok(['import', back, '--repo', s.repo, '--state', s.state]);
  expect(plain).toContain('Nothing new in it.');
  // The next file has it as Rae's still.
  ok(['share', s.repo, '--state', s.state, '--out', s.file]);
  expect(held(s.file).review.comments[1]).toMatchObject({ id: 'r0011223344556677.aa.1', author: 'Rae Reader' });
});

test('reworded by its writer it is taken as it reads; reworded here too, ours stays and both are shown', () => {
  const s = shared();
  took(s, copy(s, '1.html', reader('1', 'First')));
  expect(took(s, copy(s, '2.html', reader('1', 'Second', { revision: 2 })))).toMatchObject({ added: 0, changed: 1 });
  // An older copy that comes late.
  expect(took(s, copy(s, '1b.html', reader('1', 'First')))).toMatchObject({ changed: 0, already: 1 });
  const c2 = review(s).comments[1];
  expect(c2.body).toBe('Second');
  host(s, [(snapshot_id) => ({ type: 'save_comment', snapshot_id, id: 'c2', revision: c2.revision, anchor: c2.anchor, body: 'As Ada puts it' })]);
  expect(review(s).comments[1].author).toBe('Rae Reader');
  const third = copy(s, '3.html', reader('1', 'Third\u001b[2J', { revision: 3 }));
  const r = took(s, third);
  expect(r).toMatchObject({ added: 0, changed: 0 });
  expect(r.conflicts).toEqual([{ id: 'c2', author: 'Rae Reader', path: 'page.html', line: 1, ours: 'As Ada puts it', theirs: 'Third\u001b[2J' }]);
  const said = ok(['import', third, '--repo', s.repo, '--state', s.state]);
  expect(said).toContain('Kept yours');
  expect(said).toContain('Third?[2J');
  expect(said).not.toContain('\u001b');
  expect(review(s).comments[1].body).toBe('As Ada puts it');
});

test('one that was deleted here stays away, and nobody’s file changes the reviewer’s own', () => {
  const s = shared();
  const back = copy(s, 'b.html', reader('1', 'Gone soon'));
  took(s, back);
  host(s, [() => ({ type: 'delete', id: 'c2', revision: 1 })]);
  expect(took(s, back)).toMatchObject({ added: 0, removed: 1 });
  const forged = rewritten(s.file, join(s.dir, 'forged.html'), (d) => {
    d.review.comments[0].body = 'I approve';
    d.review.comments[0].revision = 99;
    d.review.comments.push({ ...d.review.comments[0], id: `${d.key}.c77` });
    d.review.marks = [{ unit: 'page.html#', fingerprint: 'x', state: 'viewed' }];
    d.change.files[0].units[0].name = 'Other';
  });
  expect(took(s, forged)).toMatchObject({ added: 0, own: 2 });
  const now = review(s);
  expect(now.comments.map((c: Json) => c.body)).toEqual(['Why new?']);
  expect(now.marks).toEqual([]);
});

test('the change moved on: lines are followed where they can be, and what is lost is quoted from the file', () => {
  const s = shared();
  const back = copy(s, 'm.html',
    reader('1', 'Moves', { anchor: { unit: A, path: 'a.go', side: 'head', lines: { start: 4, end: 4 }, quote: '\tnew()' } }),
    reader('2', 'Lost', { anchor: { unit: A, path: 'a.go', side: 'head', lines: { start: 3, end: 3 }, quote: 'func A() { // as it was' } }));
  put(s.repo, 'a.go', 'package a\n\n// A is new.\nfunc A() {\n\tnew()\n}\n');
  expect(took(s, back)).toMatchObject({ added: 2, moved_on: true, unplaced: 1 });
  const [, moves, lost] = review(s).comments;
  expect(moves.anchor.lines).toEqual({ start: 5, end: 5 });
  expect(lost.anchor.quote).toBe('func A() { // as it was');
});

test('another checkout takes it only with the very same change', () => {
  const s = shared();
  const other = { repo: join(s.dir, 'clone'), state: join(s.dir, 'other-state') };
  git(s.dir, 'clone', '-q', s.repo, other.repo);
  expect(refused(other, s.file)).toContain('another change');
  expect(existsSync(join(other.state, 'reviews')) && review({ dir: s.dir, ...other }).comments.length > 0).toBe(false);
  for (const f of ['a.go', 'page.html', 'logo.png']) writeFileSync(join(other.repo, f), readFileSync(join(s.repo, f)));
  expect(took(other, s.file)).toMatchObject({ added: 1, own: 0, authors: ['Ada'] });
  expect(review({ dir: s.dir, ...other }).comments[0]).toMatchObject({ author: 'Ada', body: 'Why new?' });
  expect(refused(checkout(), rewritten(s.file, join(s.dir, 't.html'), (d) => { d.change.head.tree = ''; }))).toContain('another change');
});

test('what is no shared review is refused in a sentence, and nothing of it is kept', () => {
  const s = shared();
  const write = (name: string, text: string | Buffer) => { writeFileSync(join(s.dir, name), text); return join(s.dir, name); };
  refused(s, join(s.dir, 'none.html'));
  refused(s, s.dir);
  execFileSync('mkfifo', [join(s.dir, 'pipe')]);
  refused(s, join(s.dir, 'pipe'));
  refused(s, write('1.html', '<html>hello</html>'));
  refused(s, write('2.html', Buffer.from([0xff, 0xfe, 0])));
  refused(s, write('3.html', '<script type="application/json" id="raven-data">{"format":"raven.share","version":1}</script>'));
  refused(s, write('4.html', `<script type="application/json" id="raven-data">${'['.repeat(200_000)}</script>`));
  refused(s, write('5.html', readFileSync(s.file).subarray(0, 900)));
  expect(refused(s, rewritten(s.file, join(s.dir, '6.html'), (d) => { d.version = 2; }))).toContain('newer');
  for (const [i, more] of [
    { body: ' ' }, { body: 'x'.repeat(70_000) }, { id: '' }, { id: 'r'.repeat(200) },
    { anchor: { unit: 'x#', path: '../../x', side: 'head', lines: { start: 1, end: 1 }, quote: '' } },
    { anchor: { unit: A, path: 'a.go', side: 'head', lines: { start: 5, end: 1 }, quote: '' } },
    { anchor: { unit: A, path: 'a.go', side: 'head', lines: { start: 1, end: 9_000_000_000 }, quote: '' } },
  ].entries()) refused(s, copy(s, `bad${i}.html`, reader('ok', 'Fine'), reader('bad', 'Not', more)));
  refused(s, copy(s, 'many.html', ...Array.from({ length: 2001 }, (_, i) => reader(String(i), 'Again'))));
  expect(review(s).comments).toHaveLength(1);
  // A name says who, and nothing else.
  expect(took(s, copy(s, 'name.html', reader('1', 'Hm', { author: `\u001b]0;x\u0007\u202e${'N'.repeat(500)}` })))).toMatchObject({ added: 1, authors: [`]0;x${'N'.repeat(76)}`] });
  expect(took(s, copy(s, 'nobody.html', reader('2', 'Hm', { author: undefined })))).toMatchObject({ added: 1, authors: ['A reader'] });
});

test('an agent can’t share', () => {
  const s = shared();
  expect(() => host(s, [(snapshot_id) => ({ type: 'share', snapshot_id })], true)).toThrow();
  const [, answer] = host(s, [(snapshot_id) => ({ type: 'share', snapshot_id })]);
  expect(answer.name).toBe('widgets-main.raven.html');
  expect(JSON.parse(answer.data).format).toBe('raven.share');
  expect(raven).toBeTruthy();
});
