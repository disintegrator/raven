// A wait on a review as a task (src/tasks.ts): what a host that takes tasks is told when it asks how
// the wait stands. Tried here without a host, against a background process of each test's own: the
// times that matter (how long an answer is held for the host) are short here and long in use.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { ENDED, GONE, pageFor, type Answer, type Page } from '../src/ask.ts';
import { waitTasks, type ToolResult, type WaitTasks } from '../src/tasks.ts';
import { call, raven, repository, stopWorlds, until, world, type World } from './world.ts';

const stores: WaitTasks[] = [];
after(() => {
  for (const store of stores) store.close();
  stopWorlds();
});

const say = (decision: string, more: Record<string, unknown> = {}): ToolResult => ({ content: [{ type: 'text', text: decision }], structuredContent: { decision, ...more } });
/** The waits of one host, with results that are easy to tell apart. */
function waits(w: World, holdMs = 4000): WaitTasks {
  const store = waitTasks({
    env: w.env, pollMs: 50, holdMs,
    answered: (_page: Page | undefined, answer: Answer) => say(answer.decision, answer.decision === 'commented' ? { comments: answer.comments.map((c) => c.body) } : {}),
    unanswered: () => say('none'),
    failed: (err) => ({ content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }),
  });
  stores.push(store);
  return store;
}
/** A review that is open, as open_review leaves it: its id and what a page needs to be called. */
async function opened(w: World) {
  const { page } = await pageFor({ op: 'review', dir: repository().dir, base: 'base', title: 'Count twice', wait: false }, w.env);
  const m = /^http:\/\/127\.0\.0\.1:(\d+)(\/r\/[\w-]+)\/\?t=([\w-]+)$/.exec(page.url)!;
  return { review: page.id, link: page.url, at: { port: Number(m[1]), base: m[2]!, token: m[3]! } };
}
const state = async (at: { port: number; base: string; token: string }) => (await call(at, '/api/answers')).json;
const write = async (at: { port: number; base: string; token: string }, body: string) => {
  const id = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  await call(at, '/api/rpc/comment.upsert', { changeSetId: id, anchor: { path: 'a.go', side: 'new', line: 5 }, body });
  return id;
};
const sent = async (at: { port: number; base: string; token: string }, change: string) => ((await call(at, '/api/rpc/review.get', { changeSetId: change })).json as { comments: Array<{ sent: boolean }> }).comments.map((c) => c.sent);

test('a wait that runs as a task is answered when the host next asks, and only then do the comments count as sent', async () => {
  const w = await world('', false);
  const { review, link, at } = await opened(w);
  const store = waits(w);

  const task = await store.start(review);
  assert.match(task.taskId, new RegExp(`^${review}\\.[\\w-]{12}$`), 'the id names the review, and this wait on it');
  assert.ok(task.taskId.length <= 128 && !/\s/.test(task.taskId));
  assert.deepEqual([task.status, task.statusMessage, task.ttlMs, task.pollIntervalMs, task.result], ['working', `Waiting for the review of "Count twice" to be answered at ${link}`, null, 50, undefined]);
  assert.ok(!Number.isNaN(Date.parse(task.createdAt)) && task.lastUpdatedAt >= task.createdAt);
  // The page says who waits, for as long as the task does.
  assert.deepEqual(await state(at), { waiting: true, who: 'An agent', followups: true });
  assert.equal((await store.get(task.taskId))!.status, 'working');

  // The reviewer sends. The answer is with the task, held for the host; the page is not told "sent" yet.
  const change = await write(at, 'Why two calls?');
  const sending = call(at, '/api/send', { changeSetId: change });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(await sent(at, change), [false], 'not sent while no host has it');
  // Looking at the task without asking for its answer hands nothing over.
  assert.equal(store.peek(task.taskId)!.status, 'working');
  assert.equal(store.peek('nobody.knows-this'), undefined);
  assert.deepEqual(await sent(at, change), [false]);
  // The host asks: it has the answer, and the reviewer's page hears that it arrived. (Asked until
  // it has: on a slow machine the answer may still be on its way to the task.)
  let done = (await store.get(task.taskId))!;
  assert.ok(await until(async () => (done = (await store.get(task.taskId))!).status === 'completed'));
  assert.deepEqual([done.status, done.statusMessage, done.result?.structuredContent], ['completed', 'The wait is over.', { decision: 'commented', comments: ['Why two calls?'] }]);
  assert.ok(done.lastUpdatedAt >= task.lastUpdatedAt);
  assert.equal((await sending).json.delivered, true);
  assert.deepEqual(await sent(at, change), [true]);
  assert.ok(await until(async () => (await state(at)).waiting === false));
  // Asked again, the task says the same: a result is given as often as it is asked for.
  assert.deepEqual(await store.get(task.taskId), done);
  assert.deepEqual(store.peek(task.taskId), done);
  // Cancelling what is over changes nothing.
  assert.deepEqual(await store.cancel(task.taskId), done);
});

test('an answer the host does not come for in time is kept, and is the task\'s when the host does come', async () => {
  const w = await world('', false);
  const { review, at } = await opened(w);
  // Held for less than half a second here, so that the test need not wait the four of real use.
  const store = waits(w, 400);
  const task = await store.start(review);

  // Nobody asks how the task stands. The reviewer's send finds no taker in time, and the answer is kept.
  const change = await write(at, 'Kept until the host asks.');
  assert.equal((await call(at, '/api/send', { changeSetId: change })).json.delivered, false);
  assert.deepEqual([await state(at), await sent(at, change)], [{ waiting: false, who: 'A command', ready: 'comments', followups: true }, [false]]);
  // The host asks at last. The task asks for what was kept, and hands it over as it does any answer:
  // at a question of the host's, and not sent before.
  assert.equal((await store.get(task.taskId))!.status, 'working');
  assert.deepEqual(await sent(at, change), [false]);
  let done = (await store.get(task.taskId))!;
  assert.ok(await until(async () => (done = (await store.get(task.taskId))!).status === 'completed'));
  assert.deepEqual(done.result?.structuredContent, { decision: 'commented', comments: ['Kept until the host asks.'] });
  assert.ok(await until(async () => (await state(at)).ready === undefined), 'nothing is kept any more');
  assert.deepEqual(await sent(at, change), [true]);

  // Kept, then taken back by the reviewer before the host asks: there is nothing to hand over, and the task waits on.
  const second = await store.start(review);
  assert.equal((await call(at, '/api/approve', { changeSetId: change })).json.delivered, false);
  assert.equal((await state(at)).ready, 'approval');
  await call(at, '/api/take-back');
  assert.equal((await store.get(second.taskId))!.status, 'working');
  assert.ok(await until(async () => (await state(at)).waiting === true), 'it waits again, and the page says so');
  // Approved again, with the host asking in time this time.
  const approving = call(at, '/api/approve', { changeSetId: change });
  assert.ok(await until(async () => (await store.get(second.taskId))!.status === 'completed'));
  assert.deepEqual([(await store.get(second.taskId))!.result?.structuredContent, (await approving).json.delivered], [{ decision: 'approved' }, true]);
});

test('a wait can be cancelled, and can be given an end: neither loses an answer', async () => {
  const w = await world('', false);
  const { review, link, at } = await opened(w);
  const store = waits(w);

  // Cancelled: the page hears that nobody waits, and the answer given after is kept for the next wait.
  const task = await store.start(review);
  const cancelled = (await store.cancel(task.taskId))!;
  assert.deepEqual([cancelled.status, cancelled.statusMessage, cancelled.result], ['cancelled', `Stopped waiting. The review stays open at ${link}, and an answer given there is kept for the next call.`, undefined]);
  assert.deepEqual(await store.cancel(task.taskId), cancelled, 'a host may say it twice');
  assert.ok(await until(async () => (await state(at)).waiting === false));
  const change = await write(at, 'Given after the wait was cancelled.');
  assert.equal((await call(at, '/api/send', { changeSetId: change })).json.delivered, false);
  assert.equal((await store.get(task.taskId))!.status, 'cancelled', 'the cancelled wait does not take it');
  const next = await store.start(review);
  assert.ok(await until(async () => (await store.get(next.taskId))!.status === 'completed'));
  assert.deepEqual((await store.get(next.taskId))!.result?.structuredContent, { decision: 'commented', comments: ['Given after the wait was cancelled.'] });

  // Given an end by the call: with no answer by then, the task is over and says that nobody answered.
  const brief = await store.start(review, 600);
  assert.equal((await store.get(brief.taskId))!.status, 'working');
  assert.ok(await until(async () => (await store.get(brief.taskId))!.status === 'completed'));
  assert.deepEqual((await store.get(brief.taskId))!.result?.structuredContent, { decision: 'none' });
  assert.ok(await until(async () => (await state(at)).waiting === false), 'and nobody waits any more');
});

test('a task of a process that has gone is taken up by the next one, for as long as the review is open', async () => {
  const w = await world('', false);
  const { review, at } = await opened(w);
  const first = waits(w);
  const task = await first.start(review);
  // The host is restarted: its server process goes, and a new one is asked about the task it never made.
  first.close();
  assert.ok(await until(async () => (await state(at)).waiting === false));
  const second = waits(w);
  const again = (await second.get(task.taskId))!;
  assert.deepEqual([again.taskId, again.status], [task.taskId, 'working']);
  assert.ok(await until(async () => (await state(at)).waiting === true), 'the wait is on again');
  const change = await write(at, 'For the host that came back.');
  const sending = call(at, '/api/send', { changeSetId: change });
  assert.ok(await until(async () => (await second.get(task.taskId))!.status === 'completed'));
  assert.deepEqual([(await second.get(task.taskId))!.result?.structuredContent, (await sending).json.delivered], [{ decision: 'commented', comments: ['For the host that came back.'] }, true]);

  // An id that names no review that is open, or no review at all, is a task nobody knows.
  assert.equal(await second.get('nosuchreview.abcdefgh'), undefined);
  assert.equal(await second.get('not a task id'), undefined);
  assert.equal(await second.cancel('nosuchreview.abcdefgh'), undefined);

  // The reviewer answers while no host is there at all. The answer is kept, and the host that
  // comes back to its task has it: a session that is resumed finds the answer given meanwhile.
  const away = await second.start(review);
  second.close();
  assert.ok(await until(async () => (await state(at)).waiting === false));
  await assert.rejects(second.start(review), /^Error: The host has gone/, 'a store that was closed starts nothing');
  assert.equal(await second.get(away.taskId), undefined);
  const meanwhile = await write(at, 'While the host was away.');
  assert.equal((await call(at, '/api/send', { changeSetId: meanwhile })).json.delivered, false);
  const third = waits(w);
  assert.ok(await until(async () => (await third.get(away.taskId))!.status === 'completed'));
  assert.deepEqual((await third.get(away.taskId))!.result?.structuredContent, { decision: 'commented', comments: ['While the host was away.'] });
  assert.ok(await until(async () => (await sent(at, meanwhile)).every(Boolean)), 'and now it counts as sent');
  assert.ok(await until(async () => (await state(at)).waiting === false));

  // Asked twice at once about a task it never made, a process starts one wait and not two:
  // cancelling the task leaves nobody waiting.
  const twice = `${review}.asked-twice`;
  const [one, other] = await Promise.all([third.get(twice), third.get(twice)]);
  assert.deepEqual([one!.taskId, one!.status, other], [twice, 'working', one]);
  assert.ok(await until(async () => (await state(at)).waiting === true));
  await third.cancel(twice);
  assert.ok(await until(async () => (await state(at)).waiting === false), 'no wait was left behind');
});

test('no review, no task; and a wait ends when the background process does', async () => {
  const w = await world('', false);
  const store = waits(w);
  // Nothing runs: there is nothing to wait on, and no process is started to find that out.
  await assert.rejects(store.start('never-opened'), new Error(GONE));
  assert.match(raven(w, 'background', 'status').stdout, /^The background process is not running\./);
  const { review } = await opened(w);
  // One runs, and has no review of that name: the same words, which say what to call.
  await assert.rejects(store.start(`${review}x`), new Error(GONE));

  const task = await store.start(review);
  raven(w, 'background', 'stop');
  assert.ok(await until(async () => (await store.get(task.taskId))!.status === 'completed'));
  const over = (await store.get(task.taskId))!;
  assert.deepEqual([over.statusMessage, over.result?.isError, over.result?.content], ['The wait could not go on.', true, [{ type: 'text', text: ENDED }]]);
});
