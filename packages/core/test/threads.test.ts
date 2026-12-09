// Follow-ups under notes, and an agent's replies (decision 0026): the threads log, and what the
// engine lets be written to it. The page and the agent's tools are tried in the command's tests.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ReviewEngine } from '../src/index.ts';
import { openRepo } from '../src/git/repo.ts';
import { ReviewStore } from '../src/review/store.ts';
import { replay, type ThreadEvent } from '../src/review/threads.ts';
import { fixture } from './fixture.ts';

const engines: ReviewEngine[] = [];
after(() => Promise.all(engines.map((e) => e.dispose())));

const GO = 'package app\n\nfunc A() int {\n\treturn 1\n}\n\nfunc B() int { return A() }\n';
/** A change with a review open on it, the name git signs with set, and a line of inquiry of two notes and its panel. */
async function opened(stateRoot = mkdtempSync(join(tmpdir(), 'raven-threads-'))) {
  const repo = fixture();
  repo.git('config', 'user.name', 'Ada');
  repo.commit('base', { 'app.go': 'package app\n' });
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('change', { 'app.go': GO });
  const engine = new ReviewEngine({ stateRoot });
  engines.push(engine);
  const { id } = await engine.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'one' });
  const inquiry = await engine.putInquiry(id, {
    title: 'How B counts', summary: 'It asks `A`.', author: 'An agent',
    stops: [{ path: 'app.go', line: 3, endLine: 5, body: '`A` gives one.' }, { path: 'app.go', line: 7, body: '`B` asks it.' }],
  });
  const store = new ReviewStore((await openRepo(repo.dir)).commonDir, 'one', stateRoot);
  return { repo, engine, id, inquiry, store, stateRoot };
}
const log = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);

test('a follow-up is written under a note as a draft, asked, taken, and replied to; then the next one may be written', async () => {
  const { engine, id, inquiry, store } = await opened();
  const on = { inquiry: inquiry.id, stop: inquiry.stops[0]!.id };
  const first = await engine.writeFollowup(id, { on, body: '  Why one?  ' });
  assert.deepEqual(first.about, { title: 'How B counts', path: 'app.go', line: 3, endLine: 5, note: '`A` gives one.', code: 'func A() int {\n\treturn 1\n}', author: 'An agent' });
  const [f] = first.followups;
  assert.deepEqual([f!.body, f!.author, f!.state], ['Why one?', 'Ada', 'draft']);

  // One at a time: the next waits for the reply.
  await assert.rejects(engine.writeFollowup(id, { on, body: 'And two?' }), /A follow-up here waits for its reply already/);
  // While it is the reviewer's, it can be reworded.
  await engine.writeFollowup(id, { id: f!.id, body: 'Why one, and not zero?' });
  assert.deepEqual(await engine.askFollowups(id), [f!.id]);
  assert.deepEqual(await engine.askFollowups(id), [], 'nothing more to ask');
  assert.deepEqual((await engine.askedThreads(id)).map((t) => t.followups.map((x) => [x.body, x.state])), [[['Why one, and not zero?', 'asked']]]);

  // An agent has it: its words stay as they were asked, and it stays in the thread.
  await engine.takeFollowups(id, [f!.id], 'An agent');
  assert.deepEqual(await engine.askedThreads(id), []);
  await assert.rejects(engine.writeFollowup(id, { id: f!.id, body: 'Never mind' }), /An agent has this follow-up already/);
  await assert.rejects(engine.removeFollowup(id, f!.id), /An agent has this follow-up already/);

  const [replied] = await engine.replyFollowups(id, [{ id: f!.id, body: 'Zero would be **nothing** to count.' }]);
  assert.deepEqual(replied!.followups.map((x) => [x.state, x.reply?.body, x.reply?.author]), [['answered', 'Zero would be **nothing** to count.', 'An agent']]);
  const next = await engine.writeFollowup(id, { on, body: 'And two?' });
  assert.deepEqual(next.followups.map((x) => x.state), ['answered', 'draft']);
  assert.equal(next.id, first.id, 'the same thread goes on');

  // The log says what it is first, and then each thing as it happened.
  const lines = log(store.threadsFile);
  assert.deepEqual(lines[0], { format: 'raven.threads', version: 1 });
  assert.deepEqual(lines.slice(1).map((l) => l.t), ['thread', 'followup', 'followup', 'asked', 'taken', 'reply', 'followup']);
});

test('a reply is refused whole when one of its follow-ups is not there to reply to, or a diagram in it cannot be drawn', async () => {
  const { engine, id, inquiry, store } = await opened();
  const a = (await engine.writeFollowup(id, { on: { inquiry: inquiry.id, stop: inquiry.stops[0]!.id }, body: 'Why?' })).followups[0]!;
  const b = (await engine.writeFollowup(id, { on: { inquiry: inquiry.id, stop: inquiry.stops[1]!.id }, body: 'Who calls it?' })).followups[0]!;
  await engine.askFollowups(id, [a.id]);
  const before = readFileSync(store.threadsFile, 'utf8');
  await assert.rejects(engine.replyFollowups(id, [{ id: a.id, body: 'Because.' }, { id: b.id, body: 'Nobody.' }]), new RegExp(`${b.id} has not been asked yet\\. The follow-ups that wait for a reply are ${a.id}\\. Nothing was written\\.`));
  await assert.rejects(engine.replyFollowups(id, [{ id: 'nothere', body: 'x' }]), /nothere is not a follow-up of this review \(the user may have taken it away\)/);
  await assert.rejects(engine.replyFollowups(id, [{ id: a.id, body: 'x' }, { id: a.id, body: 'y' }]), /Replied to more than once/);
  await assert.rejects(engine.replyFollowups(id, [{ id: a.id, body: '```mermaid\nflowchart LR\n  A -->\n```' }]), /Diagram 1 of the reply to \w+ could not be drawn: Parse error on line 2:[\s\S]*\n\nNothing was written\.$/);
  assert.equal(readFileSync(store.threadsFile, 'utf8'), before, 'nothing of any of them was written');
  // Replied to without being taken first: replying is having it.
  await engine.replyFollowups(id, [{ id: a.id, body: 'Because.' }]);
  await assert.rejects(engine.replyFollowups(id, [{ id: a.id, body: 'Again.' }]), new RegExp(`${a.id} has a reply already`));
});

test('a follow-up an agent took and never replied to can be asked again; one not taken can be taken away', async () => {
  const { engine, id, inquiry } = await opened();
  const t = await engine.writeFollowup(id, { on: { inquiry: inquiry.id }, body: 'Is A ever zero?' });
  assert.deepEqual(t.about, { title: 'How B counts', summary: 'It asks `A`.', author: 'An agent' }, 'on the panel: what the line of inquiry opens with');
  const f = t.followups[0]!;
  await engine.askFollowups(id);
  await engine.takeFollowups(id, [f.id], 'An agent');
  assert.deepEqual(await engine.askFollowups(id, [f.id]), [f.id]);
  const [again] = await engine.threads(id);
  assert.deepEqual([again!.followups[0]!.state, again!.followups[0]!.taken], ['asked', undefined], 'whoever took it before is forgotten');
  await engine.removeFollowup(id, f.id);
  assert.deepEqual(await engine.threads(id), [], 'a thread with no follow-up is not one');
  await assert.rejects(engine.askFollowups(id, ['nothere']), /That follow-up is not in this review any more/);
});

test('a note written again at its place keeps its follow-ups; moved or taken away, the thread stays with what the note said', async () => {
  const { engine, id, inquiry } = await opened();
  const [first, second] = inquiry.stops;
  await engine.writeFollowup(id, { on: { inquiry: inquiry.id, stop: first!.id }, body: 'Why one?' });
  await engine.writeFollowup(id, { on: { inquiry: inquiry.id, stop: second!.id }, body: 'Who else asks?' });

  // Written again: the first note in its place with new words, the second moved to another line.
  const again = await engine.putInquiry(id, {
    title: 'How B counts', summary: 'It asks `A`, once.', author: 'An agent',
    stops: [{ path: 'app.go', line: 3, endLine: 5, body: '`A` gives one, always.' }, { path: 'app.go', line: 1, body: 'The package.' }],
  });
  assert.equal(again.stops[0]!.id, first!.id, 'the same place keeps its id');
  assert.notEqual(again.stops[1]!.id, second!.id);
  const threads = await engine.threads(id);
  assert.deepEqual(threads.map((t) => [t.gone ?? false, t.about.note, t.followups[0]!.body]), [
    [false, '`A` gives one, always.', 'Why one?'],
    [true, '`B` asks it.', 'Who else asks?'],
  ]);
  // A thread whose note has gone goes on where it was: it is begun only on a note that is there.
  const gone = threads[1]!;
  await assert.rejects(engine.writeFollowup(id, { on: { inquiry: inquiry.id, stop: 'nothere' }, body: 'Hm?' }), /That note is not in this review any more/);
  await assert.rejects(engine.writeFollowup(id, { on: { inquiry: 'nothere' }, body: 'Hm?' }), /That line of inquiry is not in this review any more/);
  await engine.removeFollowup(id, gone.followups[0]!.id);
  await engine.writeFollowup(id, { on: gone.on, body: 'Still: who else asks?' });
  assert.deepEqual((await engine.threads(id)).map((t) => [t.id, t.gone ?? false]), [[threads[0]!.id, false], [gone.id, true]]);
});

test('the log is read again each time, a torn last line is passed over, and a log of a newer raven is neither read nor written to', async () => {
  const { engine, id, inquiry, store, repo, stateRoot } = await opened();
  await engine.writeFollowup(id, { on: { inquiry: inquiry.id, stop: inquiry.stops[0]!.id }, body: 'Why one?' });
  // Another process adds to it: this one reads it as it now stands.
  const [thread] = await engine.threads(id);
  const other = new ReviewEngine({ stateRoot });
  engines.push(other);
  const { id: theirs } = await other.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'one' });
  await other.askFollowups(theirs);
  assert.equal((await engine.threads(id))[0]!.followups[0]!.state, 'asked');
  appendFileSync(store.threadsFile, '{"t":"reply","at":"2026-12-09T10:00:00.000Z","to":"');
  assert.equal((await engine.threads(id))[0]!.id, thread!.id);

  writeFileSync(store.threadsFile, '{"format":"raven.threads","version":2}\n');
  await assert.rejects(engine.threads(id), /This raven\.threads record is version 2, and this raven reads up to version 1/);
  await assert.rejects(engine.writeFollowup(id, { on: { inquiry: inquiry.id }, body: 'Hm?' }), /version 2/);
  assert.equal(readFileSync(store.threadsFile, 'utf8'), '{"format":"raven.threads","version":2}\n');
});

test('the threads replayed: a removed follow-up stays removed, and what comes after it for it is passed over', () => {
  const at = '2026-12-09T10:00:00.000Z';
  const events: ThreadEvent[] = [
    { t: 'thread', at, id: 't1', on: { inquiry: 'q1', stop: 's1' }, about: { title: 'Q' } },
    { t: 'followup', at, id: 'f1', thread: 't1', body: 'One?' },
    { t: 'asked', at, ids: ['f1'] },
    { t: 'followup.remove', at, id: 'f1' },
    // Two processes at once: what was on its way for f1 does not bring it back.
    { t: 'taken', at, ids: ['f1'], by: 'An agent' },
    { t: 'followup', at, id: 'f1', thread: 't1', body: 'One, again?' },
    { t: 'reply', at, to: 'f1', body: 'Yes.', author: 'An agent' },
    { t: 'followup', at, id: 'f2', thread: 'nothere', body: 'Lost' },
  ];
  assert.deepEqual(replay(events).map((t) => [t.id, t.followups.length]), [['t1', 0]]);
});
