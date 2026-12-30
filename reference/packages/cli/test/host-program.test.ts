// `raven host`, run as the program that hosts it runs it: over standard input and output, in folders of
// its own. What it answers, how the reviewer's answer is staged and marked, and that nothing it starts
// is left when it ends, or when its process group is ended for it. The page in its frame is in
// hosted.test.ts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ChangeSetSummary, Comment, Inquiry, LspStatus, Thread } from '@raven/protocol';
import type { Described } from '../src/background.ts';
import type { Fixture } from '../../core/test/fixture.ts';
import { hostIn, stopHosts, type Host } from './hosting.ts';
import { repository, scratch, until, world, type World } from './world.ts';

after(stopHosts);

type Prepared = { ticket: string; text: string };
const rpc = <T>(h: Host, method: string, input: object) => h.ask<T>('rpc', { method, input });
const opened = async (h: Host) => (await h.ask<ChangeSetSummary>('open')).id;
const commentsOf = async (h: Host, changeSetId: string) => (await rpc<{ comments: Comment[] }>(h, 'review.get', { changeSetId })).comments;
const threadsOf = async (h: Host, changeSetId: string) => (await rpc<{ threads: Thread[] }>(h, 'threads.get', { changeSetId })).threads;
const write = (h: Host, changeSetId: string, body: string, more: object = {}) => rpc<Comment>(h, 'comment.upsert', { changeSetId, anchor: { path: 'a.go', side: 'new', line: 5 }, body, ...more });
async function start(lsp = false): Promise<{ h: Host; repo: Fixture; w: World }> {
  const repo = repository();
  repo.git('branch', '-f', 'main', 'base');
  const w = await world('', lsp);
  return { h: hostIn(w, repo.dir), repo, w };
}

test('it answers each request by its id, speaks only the protocol, and ends when its input does', async () => {
  const { h } = await start();
  assert.deepEqual(await h.ask('hello'), { version: 1 });
  const { html } = await h.ask<{ html: string }>('frame');
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-/);
  assert.ok(html.includes('window.__REVIEW__={"hosted":true}'), 'no address, key or folder');
  assert.ok(html.length < 4 * 1024 * 1024);

  const change = await h.ask<ChangeSetSummary & { title: string }>('open', { scope: 'committed' });
  assert.deepEqual([change.title, change.head, change.total.files], ['feature', 'HEAD', 1]);

  await assert.rejects(h.ask('nothing'), /Unknown method nothing/);
  await assert.rejects(h.ask('constructor'), /Unknown method constructor/);
  await assert.rejects(rpc(h, 'constructor', {}), /Unknown method constructor/);
  await assert.rejects(rpc(h, 'changeset.open', { dir: '/' }), /has one review/);
  await assert.rejects(h.ask('open', { scope: 'elsewhere' }), /Invalid option/);
  // A folder a call names is not gone by.
  assert.ok(Array.isArray((await rpc<{ rules: unknown[] }>(h, 'rules.list', { dir: '/somewhere/else' })).rules));

  // What is no request: answered where it has an id, passed over where it has none, and the next is read.
  assert.match((await h.raw(901, '{"id":901,"method":')).error!, /not JSON/);
  assert.match((await h.raw(902, '{"method":7,"id":902}')).error!, /not a request/);
  // The limit is on bytes: as many letters fit when each is one byte, and not when each is two.
  const padded = (id: number, pad: string) => h.raw(id, `{"id":${id},"method":"hello","input":{"pad":"${pad}"}}`);
  assert.match((await padded(903, 'é'.repeat(600_000))).error!, /too large/);
  assert.deepEqual((await padded(904, 'e'.repeat(600_000))).result, { version: 1 });
  h.write('what is this\n[]\nnull\n{"id":-1,"method":"hello"}\n');
  assert.deepEqual(await h.ask('hello'), { version: 1 });

  h.child.stdin!.end();
  assert.deepEqual(await h.ended, { code: 0, signal: null });
  assert.deepEqual(h.stray, [], 'nothing on standard output but answers');
});

test('a character that arrives in two pieces is read whole', async () => {
  const { h } = await start();
  const changeSetId = await opened(h);
  const bytes = Buffer.from(`${JSON.stringify({ id: 905, method: 'rpc', input: { method: 'comment.upsert', input: { changeSetId, anchor: { path: 'a.go', side: 'new', line: 5 }, body: 'Où ça? 🐦' } } })}\n`);
  const cut = bytes.indexOf('🐦') + 2;
  h.write(bytes.subarray(0, cut));
  // An answer to something else says that the first piece has been read.
  await until(() => h.child.stdin!.writableLength === 0);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(((await h.raw(905, bytes.subarray(cut, -1))).result as Comment).body, 'Où ça? 🐦');
});

test('what was asked before the input ended is answered', async () => {
  const { h } = await start();
  const hello = h.ask('hello');
  h.child.stdin!.end();
  assert.deepEqual(await hello, { version: 1 });
  await h.ended;
});

test('a folder that is no repository is said to be none, and the program goes on', async () => {
  const h = hostIn(await world('', false), mkdtempSync(join(scratch, 'bare-')));
  await assert.rejects(h.ask('describe'), /not a git repository|not inside a git repository/i);
  await assert.rejects(h.ask('open'), /repository/i);
  assert.deepEqual(await h.ask('hello'), { version: 1 });
});

test('comments are staged without a mark, and marked once what was sent has arrived', async () => {
  const { h } = await start();
  const changeSetId = await opened(h);
  await assert.rejects(h.ask('prepare', { decision: 'commented', changeSetId }), /no comments to send/);
  const first = await write(h, changeSetId, 'Why twice?');
  await write(h, changeSetId, 'And this.');
  await assert.rejects(h.ask('prepare', { decision: 'approved', changeSetId }), /comments that have not been sent/);

  const p = await h.ask<Prepared>('prepare', { decision: 'commented', changeSetId });
  assert.ok(p.ticket.length <= 128);
  assert.match(p.text, /^Review comments on the working tree[\s\S]*## a\.go[\s\S]*Why twice\?[\s\S]*And this\./);
  assert.deepEqual(await h.ask('prepare', { decision: 'commented', changeSetId }), p, 'the same answer is the same proposal');
  assert.deepEqual((await commentsOf(h, changeSetId)).map((c) => c.sent), [false, false]);

  // One is reworded while the answer is on its way: what was sent is not what it says now, so it stays.
  await write(h, changeSetId, 'Why three times?', { id: first.id });
  assert.deepEqual(await h.ask('ack', { ticket: p.ticket }), { delivered: true, closed: false, sent: 2 });
  assert.deepEqual((await commentsOf(h, changeSetId)).map((c) => [c.body, c.sent]), [['Why three times?', false], ['And this.', true]]);
  assert.deepEqual(await h.ask('ack', { ticket: p.ticket }), { delivered: true, closed: false, sent: 2 }, 'said again, it is the same');
  await assert.rejects(h.ask('ack', { ticket: 'made-up' }), /nothing was marked as sent/);

  const next = await h.ask<Prepared>('prepare', { decision: 'commented', changeSetId });
  assert.notEqual(next.ticket, p.ticket);
  assert.doesNotMatch(next.text, /And this/);
  await h.ask('ack', { ticket: next.ticket });

  const yes = await h.ask<Prepared>('prepare', { decision: 'approved', changeSetId });
  assert.equal(yes.text, 'The reviewer approved this change with no comments.');
  assert.deepEqual(await h.ask('ack', { ticket: yes.ticket }), { delivered: true, closed: false });
  assert.notEqual((await h.ask<Prepared>('prepare', { decision: 'approved', changeSetId })).ticket, yes.ticket, 'approved again, it is another answer');
});

test('an answer sent but not marked before the program ended has the same ticket in the next', async () => {
  const { h, repo, w } = await start();
  const changeSetId = await opened(h);
  await write(h, changeSetId, 'Why twice?');
  const q = await h.ask<Inquiry>('inquiry', { title: 'What is Two?', summary: 'Twice One.', stops: [{ path: 'a.go', body: 'Here.' }] });
  const { followups: [f] } = await rpc<Thread>(h, 'threads.write', { changeSetId, on: { inquiry: q.id }, body: 'Why?' });
  const staged = async (on: Host, id: string, ids?: string[]) => [
    await on.ask<Prepared>('prepare', { decision: 'commented', changeSetId: id }).catch(() => undefined),
    await on.ask<Prepared>('prepare', { decision: 'asked', changeSetId: id, ...(ids ? { ids } : {}) }),
  ] as const;
  const before = await staged(h, changeSetId);
  assert.notEqual(before[0]!.ticket, before[1].ticket);
  h.child.kill('SIGKILL');
  await h.ended;

  const next = hostIn(w, repo.dir);
  await assert.rejects(next.ask('ack', { ticket: before[0]!.ticket }), /nothing was marked/, 'it is staged again first');
  const id = await opened(next);
  assert.deepEqual(await staged(next, id), before);
  for (const p of before) await next.ask('ack', { ticket: p!.ticket });
  assert.deepEqual((await commentsOf(next, id)).map((c) => c.sent), [true]);

  // Asked again on purpose, it is another question, in this program and in the one after it.
  const again = (await staged(next, id, [f!.id]))[1];
  assert.notEqual(again.ticket, before[1].ticket);
  next.child.kill('SIGKILL');
  await next.ended;
  const last = hostIn(w, repo.dir);
  const lastId = await opened(last);
  assert.deepEqual((await staged(last, lastId, [f!.id]))[1], again);
  await last.ask('ack', { ticket: again.ticket });
  assert.notEqual((await staged(last, lastId, [f!.id]))[1].ticket, again.ticket);
});

test('a comment another process has changed since is not taken for sent, nor one it has removed', async () => {
  const { h, repo, w } = await start();
  const id = await opened(h);
  const kept = await write(h, id, 'Why twice?');
  const gone = await write(h, id, 'Drop this.');
  await write(h, id, 'As it was.');
  // The other reads the review as it is now, and does not look again.
  const other = hostIn(w, repo.dir);
  const otherId = await opened(other);
  assert.equal((await commentsOf(other, otherId)).length, 3);
  await write(h, id, 'Why three times?', { id: kept.id });
  await rpc(h, 'comment.remove', { changeSetId: id, id: gone.id });

  const p = await other.ask<Prepared>('prepare', { decision: 'commented', changeSetId: otherId });
  assert.match(p.text, /Why twice\?/);
  await other.ask('ack', { ticket: p.ticket });
  const after = hostIn(w, repo.dir);
  assert.deepEqual((await commentsOf(after, await opened(after))).map((c) => [c.body, c.sent]), [['Why three times?', false], ['As it was.', true]]);
});

test('on a detached head each scope is a review of its own, and the one an answer was staged in is marked', async () => {
  const repo = repository();
  repo.git('branch', '-f', 'main', 'base');
  repo.git('checkout', '--quiet', '--detach');
  const w = await world('', false);
  const h = hostIn(w, repo.dir);
  const id = { all: await opened(h), committed: (await h.ask<ChangeSetSummary>('open', { scope: 'committed' })).id };
  for (const [scope, last] of [['all', 'committed'], ['committed', 'all']] as const) {
    await write(h, id[scope], `On ${scope}.`);
    const q = await rpc<Inquiry>(h, 'notes.add', { changeSetId: id[scope], stop: { path: 'a.go', body: 'Here.' } });
    await rpc(h, 'threads.write', { changeSetId: id[scope], on: { inquiry: q.id }, body: 'Why?' });
    const staged = [await h.ask<Prepared>('prepare', { decision: 'commented', changeSetId: id[scope] }), await h.ask<Prepared>('prepare', { decision: 'asked', changeSetId: id[scope] })];
    // The other is the last one opened when the answer arrives.
    await h.ask('open', { scope: last });
    for (const { ticket } of staged) await h.ask('ack', { ticket });
    assert.deepEqual((await commentsOf(h, id[scope])).map((c) => [c.body, c.sent]), [[`On ${scope}.`, true]]);
    assert.deepEqual((await threadsOf(h, id[scope])).flatMap((t) => t.followups).map((f) => f.state), ['taken']);
  }

  // A reply finds its follow-up in either, whatever was opened last, and in a program started since.
  const asked = async (on: Host, changeSetId: string) => (await threadsOf(on, changeSetId)).flatMap((t) => t.followups)[0]!;
  const [all, committed] = [await asked(h, id.all), await asked(h, id.committed)];
  await h.ask('describe');
  assert.deepEqual(await h.ask('reply', { replies: [{ id: committed.id, body: 'Because.' }] }), { replied: 1 });
  assert.equal((await asked(h, id.committed)).state, 'answered');
  h.child.stdin!.end();
  await h.ended;
  const next = hostIn(w, repo.dir);
  await assert.rejects(next.ask('reply', { replies: [{ id: committed.id, body: 'Again.' }] }), /has a reply already/);
  assert.deepEqual(await next.ask('reply', { replies: [{ id: all.id, body: 'Because.' }] }), { replied: 1 });
});

test('proposals never sent are kept only so many at a time', async () => {
  const { h } = await start();
  const changeSetId = await opened(h);
  const c = await write(h, changeSetId, 'v0');
  const first = await h.ask<Prepared>('prepare', { decision: 'commented', changeSetId });
  for (let i = 1; i <= 32; i++) {
    await write(h, changeSetId, `v${i}`, { id: c.id });
    await h.ask('prepare', { decision: 'commented', changeSetId });
  }
  await assert.rejects(h.ask('ack', { ticket: first.ticket }), /not held here any more/);
});

test('an agent explains, folds and replies; follow-ups are given with their context, and only then taken', async () => {
  const { h } = await start();
  const changeSetId = await opened(h);
  const about = await h.ask<Described>('describe');
  assert.deepEqual([about.files[0]!.path, about.files[0]!.units.map((u) => u.name)], ['a.go', ['Two']]);
  const stop = { path: 'a.go', line: 5, body: 'It adds One twice.' };
  const q = await h.ask<Inquiry>('inquiry', { title: 'What is Two?', summary: 'Twice One.', stops: [stop] });
  assert.equal(q.author, 'An agent');
  const other = await h.ask<Inquiry>('inquiry', { title: 'And One?', summary: 'One.', stops: [{ path: 'a.go', body: 'Here.' }] });
  assert.deepEqual((await h.ask<Inquiry[]>('order', { ids: [other.id] })).map((x) => x.id), [other.id, q.id]);
  assert.deepEqual((await h.ask<Inquiry[]>('remove', { ids: [other.id] })).map((x) => x.id), [q.id]);
  await assert.rejects(h.ask('inquiry', { title: 'x', summary: 'y', stops: [{ path: 'gone.go', body: 'z' }] }), /no such file/);
  assert.deepEqual(await h.ask('view', { shown: 'diff' }), { shown: 'diff' });
  assert.equal((await h.ask<unknown[]>('focus', { folds: [{ path: 'a.go', side: 'new', line: 4, why: 'a blank line' }] })).length, 1);
  assert.equal((await h.ask<{ drawn: boolean }>('diagram', { source: '```mermaid\nflowchart LR\n a --> b\n```' })).drawn, true);
  assert.equal((await h.ask<{ drawn: boolean }>('diagram', { source: 'flowchart LR\n a -->' })).drawn, false);

  await assert.rejects(h.ask('prepare', { decision: 'asked', changeSetId }), /no follow-ups to ask/);
  const t = await rpc<Thread>(h, 'threads.write', { changeSetId, on: { inquiry: q.id, stop: q.stops[0]!.id }, body: 'Why not double it?' });
  const id = t.followups[0]!.id;
  const p = await h.ask<Prepared>('prepare', { decision: 'asked', changeSetId });
  assert.match(p.text, new RegExp(`### Follow-up ${id}: on the note on a\\.go:5, in "What is Two\\?"`));
  assert.match(p.text, /It adds One twice\.[\s\S]*func Two\(\)[\s\S]*asks:\n\n> Why not double it\?[\s\S]*reply_to_followups/);
  assert.doesNotMatch(p.text, /wait_for_review/);
  assert.equal((await threadsOf(h, changeSetId))[0]!.followups[0]!.state, 'draft');
  await assert.rejects(h.ask('reply', { replies: [{ id, body: 'Because.' }] }), /has not been asked yet/);

  assert.deepEqual(await h.ask('ack', { ticket: p.ticket }), { delivered: true, asked: 1 });
  assert.equal((await threadsOf(h, changeSetId))[0]!.followups[0]!.state, 'taken');
  // Asked again, as when the agent never replied: only by name, and as another question.
  await assert.rejects(h.ask('prepare', { decision: 'asked', changeSetId }), /no follow-ups to ask/);
  const again = await h.ask<Prepared>('prepare', { decision: 'asked', changeSetId, ids: [id] });
  assert.notEqual(again.ticket, p.ticket);
  await h.ask('ack', { ticket: again.ticket });

  // A follow-up asked meanwhile is the reviewer's to send: a reply takes none with it.
  await rpc(h, 'threads.write', { changeSetId, on: { inquiry: q.id }, body: 'Any others?' });
  assert.deepEqual(await h.ask('reply', { replies: [{ id, body: 'It **could**.' }] }), { replied: 1 });
  const after = (await threadsOf(h, changeSetId)).flatMap((x) => x.followups);
  assert.deepEqual(after.map((f) => [f.body, f.state]), [['Why not double it?', 'answered'], ['Any others?', 'draft']]);
  await assert.rejects(h.ask('prepare', { decision: 'asked', changeSetId, ids: [id] }), /has its reply/);

  // One reworded after it was sent is not what the agent has: it stays a draft.
  const second = await h.ask<Prepared>('prepare', { decision: 'asked', changeSetId });
  await rpc(h, 'threads.write', { changeSetId, id: after[1]!.id, body: 'Any other callers?' });
  await h.ask('ack', { ticket: second.ticket });
  assert.deepEqual((await threadsOf(h, changeSetId)).flatMap((x) => x.followups).map((f) => f.state), ['answered', 'draft']);
});

// ------------------------------------------------------------------ what it starts, ends

const alive = (pid: number) => {
  try {
    // A process nobody has collected yet has ended all the same.
    return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim().startsWith('Z');
  } catch {
    return false;
  }
};
const groupOf = (pid: number) => Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }));

/** A host with a language server of the worst kind: behind a launcher, deaf to its input ending and to being asked to stop. */
async function withServer(): Promise<{ h: Host; server: number; launcher: number }> {
  const repo = repository();
  repo.git('branch', '-f', 'main', 'base');
  const w = await world();
  const pids = join(w.home, 'pids');
  const real = join(w.home, 'deaf.mjs');
  writeFileSync(real, `process.on('SIGTERM', () => {});\nsetInterval(() => {}, 1000);\nconst end = process.stdin.on.bind(process.stdin);\nprocess.stdin.on = (what, fn) => (what === 'end' ? process.stdin : end(what, fn));\nprocess.exit = () => {};\nawait import(${JSON.stringify(join(import.meta.dirname, '../../core/test/fake-lsp.mjs'))});\n`);
  const launcher = join(w.home, 'launch.sh');
  writeFileSync(launcher, `#!/bin/sh\nexec 3<&0\n"${process.execPath}" "${real}" <&3 &\necho "$$ $!" > "${pids}"\nwait\n`, { mode: 0o755 });
  const config = join(w.home, 'config/raven/config.toml');
  writeFileSync(config, readFileSync(config, 'utf8').replace(/^command = .*$/m, `command = ["${launcher}"]`));
  const h = hostIn(w, repo.dir);
  const changeSetId = await opened(h);
  assert.ok(await until(async () => (await rpc<LspStatus>(h, 'lsp.status', { changeSetId, start: true })).servers[0]?.state === 'ready'), 'the server is ready');
  assert.ok(existsSync(pids));
  const [launch, server] = readFileSync(pids, 'utf8').trim().split(' ').map(Number);
  assert.deepEqual([groupOf(launch!), groupOf(server!)], [h.child.pid, h.child.pid], 'both are in the group of the program');
  return { h, server: server!, launcher: launch! };
}

for (const [how, stop] of [['its input', (h: Host) => h.child.stdin!.end()], ['a signal', (h: Host) => h.child.kill('SIGTERM')]] as const) {
  test(`ended by ${how}, it ends in time, and what is deaf to that is in its group for whoever ends it`, async () => {
    const { h, server, launcher } = await withServer();
    const from = Date.now();
    stop(h);
    assert.deepEqual(await h.exited, { code: 0, signal: null });
    assert.ok(Date.now() - from < 6500);
    assert.ok(!alive(launcher), 'the process it started itself');
    // Never looked up and signalled by its id: the host that started the group ends it, as docs/host.md asks.
    assert.equal(groupOf(server), h.child.pid);
    process.kill(-h.child.pid!, 'SIGKILL');
    assert.ok(await until(() => !alive(server), 2000));
  });
}

test('ended while a language server has not answered yet, it does not wait for it', async () => {
  const repo = repository();
  repo.git('branch', '-f', 'main', 'base');
  const w = await world();
  const config = join(w.home, 'config/raven/config.toml');
  writeFileSync(config, readFileSync(config, 'utf8').replace('env = {', 'env = { FAKE_LSP_MODE = "never-ready",'));
  const h = hostIn(w, repo.dir);
  await opened(h);
  assert.ok(await until(() => existsSync(w.lspLog)), 'the server is there');
  const from = Date.now();
  h.child.stdin!.end();
  assert.deepEqual(await h.ended, { code: 0, signal: null });
  assert.ok(Date.now() - from < 4000);
});

test('its group ended for it, everything is gone', async () => {
  const { h, server, launcher } = await withServer();
  process.kill(-h.child.pid!, 'SIGKILL');
  assert.equal((await h.ended).signal, 'SIGKILL');
  assert.ok(await until(() => !alive(server) && !alive(launcher), 2000));
});
