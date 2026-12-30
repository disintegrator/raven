// `raven host` as a program with a window of its own uses it: protocol 1, which Regolith's Raven plugin for
// Pi Roam speaks. The program built by cli/build.ts, or RAVEN_BIN.
//   bun test ./agent/pi.ts
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { anchor, clean, type Json, PiHost, Talk, world } from './world.ts';

setDefaultTimeout(40_000);
afterAll(clean);

const refusal = (what: Promise<unknown>) => what.then(() => 'not refused', (e: Error) => e.message);

test('hello, then one answer for each request and nothing unasked', async () => {
  const w = world();
  // Whatever the settings say of language servers: a word about them before hello ends the protocol.
  const h = new PiHost(w, { ...w.env, RAVEN_LSP: 'off' });
  await Bun.sleep(1500);
  expect(h.stray).toEqual([]);
  expect(await h.ask('hello')).toEqual({ version: 1 });
  // The page a build has in it; a build without one says so.
  const { html } = await h.ask('frame');
  expect(html).toStartWith('<!doctype html>');
  expect(html).not.toContain(w.repo);

  const opened = await h.ask('open', { scope: 'all' });
  expect(opened).toMatchObject({ title: 'feature', baseRef: 'main', worktree: true, total: { files: 1 } });
  expect(opened.id).toBe(opened.key);
  expect(opened.messages).toBeUndefined();

  // The checkout moves on, and an agent writes: the program is told of neither until it asks.
  w.write('greet.go', 'package a\n');
  await Bun.sleep(3000);
  expect(h.stray).toEqual([]);
  expect((await h.ask('open', {})).key).not.toBe(opened.key);
  expect(await h.end()).toBe(0);
  expect(h.err).toBe('');
});

test('what is no request is refused under its id, or passed over', async () => {
  const h = new PiHost(world());
  await h.ask('hello');
  const raw = (id: number, line: string) => { const reply = h.heard(id); h.write(`${line}\n`); return reply; };
  expect((await raw(1001, '{"id":1001,"method":"nope"}')).error).toContain('no method');
  expect((await raw(1002, '{"id":1002,"method":"open","input":[]}')).error).toContain('object');
  expect((await raw(1003, '{"id": 1003, "method": oh}')).error).toContain('JSON');
  expect((await raw(1004, '{"id":1004,"method":"inquiry","input":{"title":7}}')).error).toContain('"title" should be');
  h.write('nonsense\n\n{"method":"hello"}\n{"id":-1,"method":"hello"}\n{"id":1.5,"method":"hello"}\n');
  expect((await raw(1005, `{"id":1005,"method":"hello","input":{"pad":"${'x'.repeat(1 << 20)}"}}`)).error).toContain('too large');
  expect(await h.ask('hello')).toEqual({ version: 1 });
  // A character in two pieces, and two requests in one.
  const line = Buffer.from('{"id":1006,"method":"diagram","input":{"source":"flowchart LR\\n a[é] --> b"}}\n{"id":1007,"method":"hello"}\n');
  const both = Promise.all([h.heard(1006), h.heard(1007)]);
  const cut = line.indexOf(0xc3) + 1;
  h.write(line.subarray(0, cut));
  await Bun.sleep(50);
  h.write(line.subarray(cut));
  expect((await both).map((r) => r.id)).toEqual([1006, 1007]);
  expect(h.stray).toEqual([]);
});

test('an answer is staged, sent by the program, and marked once it says so', async () => {
  const w = world();
  const h = new PiHost(w);
  const opened = await h.open();
  const changeSetId = opened.change.snapshot_id;
  expect(await refusal(h.ask('prepare', { decision: 'commented', changeSetId }))).toBe('There are no comments to send.');
  await h.command({ type: 'save_comment', snapshot_id: changeSetId, anchor: anchor(opened, 'Hi', 6), body: 'Why a variable?' });
  expect(await refusal(h.ask('prepare', { decision: 'approved', changeSetId }))).toContain('not sent');

  const first = await h.ask('prepare', { decision: 'commented', changeSetId });
  expect(first.text).toContain('Why a variable?');
  expect(first.text).toContain('greet.go, line 6');
  expect(await h.ask('prepare', { decision: 'commented', changeSetId })).toEqual(first);
  // Thought better of: nothing changed.
  expect((await h.open()).review.comments[0].sent).toBe(false);

  // The program ended between sending and marking. Another stages the same, and marks it.
  await h.end();
  const again = new PiHost(w);
  expect(await again.ask('prepare', { decision: 'commented', changeSetId })).toEqual(first);
  const receipt = await again.ask('ack', { ticket: first.ticket });
  expect(receipt).toMatchObject({ delivered: true, closed: false });
  expect(receipt.review.comments[0].sent).toBe(true);
  expect((await again.ask('ack', { ticket: first.ticket })).review.comments[0].sent).toBe(true);
  expect(await refusal(again.ask('ack', { ticket: 'made up' }))).toContain('no such ticket');

  const approval = await again.ask('prepare', { decision: 'approved', changeSetId });
  expect(approval.text).toContain('approve');
  w.write('greet.go', 'package a\n');
  expect(await refusal(again.ask('prepare', { decision: 'approved', changeSetId }))).toContain('changed since');
});

test('the page hears of what others do when it asks, one question at a time', async () => {
  const w = world();
  const h = new PiHost(w);
  const opened = await h.open();
  const events = (page = 'page-1') => h.ask('rpc', { method: 'raven.events', input: { page } });
  // Of its language servers it may hear first, whatever this machine has installed.
  const next = async (type: string, page?: string): Promise<Json> => {
    for (;;) for (const m of (await events(page)).messages) if (m.event.type === type) return m.event;
  };
  await Bun.sleep(1200);
  await Promise.race([events(), Bun.sleep(300)]);
  const held = events();
  const second = next('review_changed');
  // Asking again ends the question before it.
  expect(await held).toEqual({ messages: [] });
  const { id } = await h.ask('inquiry', { title: 'How does Hi greet?', summary: 'It adds a name.', numbered: true, stops: [{ path: 'greet.go', line: 5, endLine: 6, body: 'The name.' }, { path: 'other.go', body: 'Who calls it.' }] });
  expect(await second).toMatchObject({ type: 'review_changed', review: { inquiries: [{ id, title: 'How does Hi greet?', author: { by: 'agent' } }] } });

  // Another page of the same review hears what the first one does.
  await h.open('page-2');
  const other = next('review_changed', 'page-2');
  await h.command({ type: 'save_comment', snapshot_id: opened.change.snapshot_id, anchor: anchor(opened, 'Hi', 6), body: 'Hm' });
  expect((await other).review.comments).toHaveLength(1);

  // The checkout moved on: said once somebody watches.
  const stale = next('change_stale');
  w.write('greet.go', 'package a\n');
  expect((await stale).snapshot_id).toBe(opened.change.snapshot_id);
  // Held when the input ends: answered all the same.
  const last = events();
  await Bun.sleep(50);
  const ended = h.end();
  expect(await last).toEqual({ messages: [] });
  expect(await ended).toBe(0);
});

test('an agent explains, folds, orders and replies, and sees no draft', async () => {
  const w = world();
  const h = new PiHost(w);
  const opened = await h.open();
  const snapshot_id = opened.change.snapshot_id;
  const about = await h.ask('describe');
  expect(about).toMatchObject({ base: 'main', head: 'the working tree', inquiries: [], focus: { folds: 0, view: 'focus', by: 'settings' } });
  expect(about.files).toEqual([{ path: 'greet.go', status: 'modified', additions: 6, deletions: 1, units: [{ name: 'Hi', kind: 'declaration', lines: [3, 7] }, { name: 'More', kind: 'declaration', lines: [12, 15] }], added: [[5, 6], [12, 15]], removed: [[5, 5]] }]);

  const stop = { path: 'greet.go', line: 6, body: 'Here.' };
  const one = await h.ask('inquiry', { title: 'One', summary: 'First.', stops: [stop] });
  const two = await h.ask('inquiry', { title: 'Two', summary: 'Second.', stops: [stop] });
  expect(one.stops).toHaveLength(1);
  expect(await refusal(h.ask('inquiry', { title: 'Bad', summary: 'x', stops: [stop, { path: 'gone.go', line: 1, body: 'x' }] }))).toContain('gone.go');
  expect(await refusal(h.ask('inquiry', { title: 'Bad', summary: 'x', stops: [{ path: '../secret', body: 'x' }] }))).not.toBe('not refused');
  expect(await h.ask('order', { ids: [two.id] })).toEqual([{ id: two.id, title: 'Two' }, { id: one.id, title: 'One' }]);
  expect(await refusal(h.ask('remove', { ids: [one.id, 'nope'] }))).toContain('nope');
  expect(await h.ask('remove', { ids: [one.id] })).toEqual([{ id: two.id, title: 'Two' }]);

  expect(await h.ask('focus', { folds: [{ path: 'greet.go', side: 'new', line: 13, endLine: 15, why: 'a stub' }] })).toMatchObject([{ path: 'greet.go', side: 'new', line: 13, endLine: 15 }]);
  expect(await refusal(h.ask('focus', { folds: [{ path: 'greet.go', side: 'new', line: 1, why: 'not changed' }] }))).toContain('greet.go');
  expect(await h.ask('view', { shown: 'diff' })).toEqual({ shown: 'diff' });

  await h.command({ type: 'ask', snapshot_id, on: { type: 'note', on: { inquiry: two.id, note: two.stops[0].id } }, body: 'Who calls this?' });
  await h.command({ type: 'save_comment', snapshot_id, anchor: anchor(opened, 'Hi', 6), body: 'A SECRET DRAFT' });
  expect(JSON.stringify([await h.ask('describe'), await h.ask('open', {})])).not.toContain('SECRET');
  const draft = (await h.open()).review.questions[0].id;
  // Not asked yet: there is nothing to reply to, and nothing to learn from trying.
  expect(await refusal(h.ask('reply', { replies: [{ id: draft, body: 'Only main.' }] }))).not.toBe('not refused');
  const { ticket, text } = await h.ask('prepare', { decision: 'asked', changeSetId: snapshot_id });
  expect(text).toContain('Who calls this?');
  expect(text).toContain(draft);
  expect(text).not.toContain('SECRET');
  await h.ask('ack', { ticket });
  expect(await h.ask('reply', { replies: [{ id: draft, body: 'Only **main**.' }] })).toEqual({ replied: 1 });
  expect((await h.open()).review.questions[0].reply).toMatchObject({ body: 'Only **main**.', author: { by: 'agent' } });
  expect(h.stray).toEqual([]);
});

test('what needs the person’s yes is no ordinary command of the page', async () => {
  const h = new PiHost(world());
  const opened = await h.open();
  const snapshot_id = opened.change.snapshot_id;
  for (const command of [
    { type: 'allow_tools', allow: true }, { type: 'prepare', snapshot_id, decision: 'approve' }, { type: 'ack', ticket: 'x' }, { type: 'send', ticket: 'x' },
    { type: 'open' }, { type: 'share', snapshot_id }, { type: 'take' }, { type: 'took', ticket: 'x' }, { type: 'reply', replies: [] }, { type: 'show_as', view: 'diff' },
  ]) expect(await refusal(h.command(command))).toContain('Only the program around this page');
  expect(await refusal(h.ask('share', { changeSetId: snapshot_id }))).toContain('raven share');
  // Trust is asked by a name the program knows, about the change on show, and is answered with the servers.
  expect(await refusal(h.ask('rpc', { method: 'lsp.trust', input: { changeSetId: 'another', allowed: true } }))).toContain('Open it');
  const { messages } = await h.ask('rpc', { method: 'lsp.trust', input: { changeSetId: snapshot_id, allowed: false } });
  expect(messages[0].answer.type).toBe('servers');
});

test('a checkout that is none, and a branch that is another, are said in a sentence', async () => {
  const w = world();
  const none = new PiHost({ ...w, repo: `${w.dir}/none` });
  expect(await none.ask('hello')).toEqual({ version: 1 });
  expect(await refusal(none.ask('open'))).not.toBe('not refused');
  // Tried again each time: it may have become one.
  spawnSync('git', ['init', '-q', '-b', 'main', `${w.dir}/none`], { env: w.env });
  expect((await none.ask('open')).total.files).toBe(0);
});

test('a language server answers late, stays in the program’s group, and ends with it', async () => {
  const w = world();
  mkdirSync(join(w.env.XDG_CONFIG_HOME!, 'raven'), { recursive: true });
  writeFileSync(join(w.env.XDG_CONFIG_HOME!, 'raven/config.toml'), `[lsp.servers.fake]\nlanguages = ["fake"]\nroots = ["fake.toml"]\ncommand = [${JSON.stringify(process.execPath)}, ${JSON.stringify(join(import.meta.dir, '../nav/server.ts'))}]\n[languages]\nfake = [".fake"]\n`);
  w.write('fake.toml', '');
  w.write('a.fake', 'uses Name here\ndef Name\n');
  const h = new PiHost(w);
  const { change } = await h.open();
  const precise = await h.command({ type: 'look_up_precisely', snapshot_id: change.snapshot_id, from: { path: 'a.fake', side: 'head', line: 1, column: 5 }, name: 'Name' });
  expect(precise).toMatchObject({ type: 'precise', precise: { type: 'found', result: { definitions: [{ place: { path: 'a.fake', line: 2 } }] } } });
  const group = () => spawnSync('ps', ['-eo', 'pgid=,pid=,args='], { encoding: 'utf8' }).stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter(([pgid]) => Number(pgid) === h.child.pid).map(([, pid, ...args]) => [Number(pid), args.join(' ')] as const);
  // Whoever started the program ends its group: the server has to be in it, also when the program is killed.
  expect(group().some(([pid, args]) => pid !== h.child.pid && args.includes('nav/server.ts'))).toBe(true);
  expect(await h.end()).toBe(0);
  expect(group()).toEqual([]);
});

test('the direct lines work as before, whoever speaks first', async () => {
  const w = world();
  const h = new Talk(['host', '--agent'], { cwd: w.repo, env: w.env });
  const say = (id: number, line: object) => { const reply = h.heard(id); h.write(`${JSON.stringify({ id, ...line })}\n`); return reply; };
  h.write('\n');
  await Bun.sleep(700);
  expect(h.stray).toEqual([]);
  expect((await say(1, { command: { type: 'open' } })).answer.type).toBe('opened');
  // An agent's process has no reviewer's side, by whatever protocol.
  expect((await say(2, { method: 'open' })).type).toBe('failed');
  const only = new Talk(['host', '--agent'], { cwd: w.repo, env: w.env });
  const reply = only.heard(1);
  only.write('{"id":1,"method":"hello"}\n');
  expect((await reply).type).toBe('failed');
});
