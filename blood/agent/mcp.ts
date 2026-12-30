// `raven mcp` as an agent's host runs it: over standard input and output, through the client of the official
// SDK, on both of the protocol's eras. The reviewer is a `raven host` beside it, which is what the page
// speaks to: they meet in the review's store and nowhere else.
//   bun test ./agent/mcp.ts
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { anchor, clean, type Json, RAVEN, Talk, type World, world } from './world.ts';

setDefaultTimeout(60_000);
const MODERN = '2026-07-28';
const TASKS = 'io.modelcontextprotocol/tasks';
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  await clean();
});

interface Told { text: string; record: Json; error: boolean }

/** An agent's host. */
class Agent {
  readonly shown: string[] = [];
  readonly progress: string[] = [];
  readonly client: Client;
  private constructor(client: Client) { this.client = client; }

  static async start(w: World, { modern = true, args = [] as string[], shows = false } = {}): Promise<Agent> {
    const client = new Client({ name: 'raven-test-host', version: '1.0.0' }, {
      ...(modern ? { versionNegotiation: { mode: { pin: MODERN } } } : {}),
      ...(shows ? { capabilities: { elicitation: { url: {} } } } : {}),
    });
    const agent = new Agent(client);
    if (shows) client.setRequestHandler('elicitation/create', async (request) => { agent.shown.push((request.params as Json).url); return { action: 'accept' as const }; });
    clients.push(client);
    await client.connect(new StdioClientTransport({ command: RAVEN, args: ['mcp', ...args], cwd: w.repo, env: w.env }));
    return agent;
  }

  async call(name: string, args: object = {}, signal?: AbortSignal): Promise<Told> {
    const r: Json = await this.client.callTool({ name, arguments: args as Record<string, unknown> }, { timeout: 50_000, ...(signal ? { signal } : {}), onprogress: (p) => { this.progress.push(p.message ?? ''); } });
    return { text: r.content.map((c: Json) => c.text).join('\n'), record: r.structuredContent, error: r.isError === true };
  }
  async ok(name: string, args: object = {}): Promise<Json> {
    const r = await this.call(name, args);
    if (r.error) throw new Error(`${name}: ${r.text}`);
    return r.record;
  }
  async no(name: string, args: object = {}): Promise<string> {
    const r = await this.call(name, args);
    if (!r.error) throw new Error(`${name} was not refused: ${r.text}`);
    return r.text;
  }
}

/** The reviewer's own process, as the page has it. */
class Reviewer extends Talk {
  opened: Json;
  constructor(w: World) { super(['host'], { cwd: w.repo, env: w.env }); }
  static async start(w: World): Promise<Reviewer> {
    const r = new Reviewer(w);
    r.opened = await r.say({ type: 'open' });
    return r;
  }
  async say(command: object): Promise<Json> {
    const id = this.id();
    const reply = this.heard(id, JSON.stringify(command));
    this.write(`${JSON.stringify({ id, command })}\n`);
    const m = await reply;
    if (m.type !== 'answer') throw new Error(`${m.code}: ${m.message}`);
    return m.answer;
  }
  get snapshot_id(): string { return this.opened.change.snapshot_id; }
  comment(body: string, line = 6) { return this.say({ type: 'save_comment', snapshot_id: this.snapshot_id, anchor: anchor(this.opened, 'Hi', line), body }); }
  /** Sends as the page does: the text is staged, agreed to, and left for whoever takes it. */
  async send(decision: 'comment' | 'approve' | 'ask'): Promise<string> {
    const { ticket } = await this.say({ type: 'prepare', snapshot_id: this.snapshot_id, decision });
    await this.say({ type: 'send', ticket });
    return ticket;
  }
  async review(): Promise<Json> { return (await this.say({ type: 'open' })).review; }
  /** Whether the page says that an agent waits, once it says anything. */
  async waited(want: boolean, ms = 12_000): Promise<void> {
    const until = Date.now() + ms;
    for (;;) {
      const last = this.stray.filter((m) => m.event?.type === 'agent_waits').at(-1)?.event.waits ?? false;
      if (last === want) return;
      if (Date.now() > until) throw new Error(`the page still says that an agent ${last ? 'waits' : 'does not wait'}`);
      await Bun.sleep(50);
    }
  }
}

for (const modern of [true, false]) test(`the tools and the skill, ${modern ? 'in the 2026 revision' : 'after a handshake'}`, async () => {
  const w = world();
  const { client } = await Agent.start(w, { modern });
  expect(client.getServerVersion()?.name).toBe('raven');
  expect(client.getInstructions()).toContain('Never open the link or answer the review yourself.');
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(['open_review', 'wait_for_review', 'reply_to_followups', 'describe_review', 'add_inquiry', 'remove_inquiry', 'order_inquiries', 'check_diagram', 'focus_review', 'configure_review']);
  for (const t of tools) expect([t.name, !!t.title, !!t.outputSchema, !!t.annotations]).toEqual([t.name, true, true, true]);
  // The skill in the repository, word for word, with the size and digest a host checks it by.
  const skills = new SkillsClient(client);
  expect(skills.supported).toBe(true);
  const { skills: listed } = await skills.list();
  expect(listed.map((s) => s.uri)).toEqual(['skill://raven/SKILL.md']);
  expect(listed[0]!.frontmatter).toMatchObject({ name: 'raven', license: 'MIT' });
  const text = readFileSync(process.env.RAVEN_SKILL ?? join(import.meta.dir, '../../skills/raven/SKILL.md'), 'utf8');
  const read = await client.readResource({ uri: 'skill://raven/SKILL.md' });
  expect((read.contents[0] as Json).text).toBe(text);
  expect((await client.listResources()).resources.map((r) => r.uri)).toEqual(['skill://raven/SKILL.md']);
});

test('a review is opened once, waited on, and answered', async () => {
  const w = world();
  const agent = await Agent.start(w);
  const opened = await agent.ok('open_review');
  expect(opened).toMatchObject({ title: 'feature', base: 'main', head: 'the working tree', files: 1, additions: 6, deletions: 1, already_open: false, browser_opened: false });
  expect(opened.link).toStartWith('http://127.0.0.1:');
  expect(opened.next).toContain(opened.review_id);
  const { review_id } = opened;
  expect(await agent.ok('open_review', { directory: w.repo })).toMatchObject({ review_id, link: opened.link, already_open: true });
  // Its page is there, and is Raven's.
  expect(await (await fetch(opened.link)).text()).toContain('Raven');

  const none = await agent.ok('wait_for_review', { review_id, timeout_seconds: 0 });
  expect(none).toMatchObject({ decision: 'none', comments: [], link: opened.link });

  const reviewer = await Reviewer.start(w);
  await reviewer.comment('Why a variable?');
  // A draft is nobody's but the reviewer's.
  expect(await agent.ok('wait_for_review', { review_id, timeout_seconds: 0 })).toMatchObject({ decision: 'none' });
  const waiting = agent.ok('wait_for_review', { review_id, timeout_seconds: 30 });
  await reviewer.waited(true);
  await reviewer.send('comment');
  const answer = await waiting;
  expect(answer).toMatchObject({ decision: 'commented', comments: [{ path: 'greet.go', line: 6, side: 'new', body: 'Why a variable?', quote: '\treturn "hello " + name' }] });
  expect(answer.message).toContain('Why a variable?');
  expect((await reviewer.review()).comments[0].sent).toBe(true);
  await reviewer.waited(false);

  // Given while nobody waits, it is kept for the next call, also of another process.
  await reviewer.send('approve');
  await agent.client.close();
  const next = await Agent.start(w);
  expect(await next.ok('wait_for_review', { review_id })).toMatchObject({ decision: 'approved', comments: [] });
  expect(await next.ok('wait_for_review', { review_id, timeout_seconds: 0 })).toMatchObject({ decision: 'none' });
});

test('a wait that ends early loses nothing', async () => {
  const w = world();
  const agent = await Agent.start(w);
  const { review_id } = await agent.ok('open_review');
  const reviewer = await Reviewer.start(w);
  await reviewer.comment('One');
  const stop = new AbortController();
  const waiting = agent.call('wait_for_review', { review_id, timeout_seconds: 40 }, stop.signal).catch(() => 'stopped');
  await reviewer.waited(true);
  stop.abort();
  expect(await waiting).toBe('stopped');
  await reviewer.waited(false);
  await reviewer.send('comment');
  expect((await reviewer.review()).comments[0].sent).toBe(false);
  expect(await agent.ok('wait_for_review', { review_id })).toMatchObject({ decision: 'commented' });

  // Taken back before anybody had it, it is no answer.
  await reviewer.comment('Two', 5);
  const ticket = await reviewer.send('comment');
  await reviewer.say({ type: 'withdraw', ticket });
  expect(await agent.ok('wait_for_review', { review_id, timeout_seconds: 0 })).toMatchObject({ decision: 'none' });
});

test('an approval of what is no longer there reaches no agent', async () => {
  const w = world();
  const agent = await Agent.start(w);
  const { review_id } = await agent.ok('open_review');
  const reviewer = await Reviewer.start(w);
  await reviewer.send('approve');
  w.write('greet.go', 'package a\n');
  expect(await agent.ok('wait_for_review', { review_id, timeout_seconds: 1 })).toMatchObject({ decision: 'none' });
});

test('an agent explains, folds, orders and answers follow-ups', async () => {
  const w = world();
  const agent = await Agent.start(w);
  const { review_id, link } = await agent.ok('open_review');
  const about = await agent.call('describe_review', { review_id });
  expect(about.record).toMatchObject({ title: 'feature', base: 'main', link, inquiries: [], focus: { folds: 0, view: 'focus', by: 'settings' } });
  expect(about.text).toContain('greet.go (modified, +6 -1): Hi 3-7, More 12-15; adds 5-6 12-15; removes 5');

  expect(await agent.ok('check_diagram', { diagrams: ['flowchart LR\n  a --> b'] })).toMatchObject({ diagrams: [{ drawn: true, kind: 'flowchart' }] });
  expect(await agent.ok('check_diagram', { diagrams: ['erDiagram\n  A ||--o{ B : has'] })).toMatchObject({ diagrams: [{ drawn: true, kind: 'er' }] });
  const bad = await agent.ok('check_diagram', { diagrams: ['flowchart LR\n  a --> b', 'flowchart LR\n  a -->'] });
  expect(bad.diagrams.map((d: Json) => d.drawn)).toEqual([true, false]);
  expect(bad.diagrams[1].error.length).toBeGreaterThan(5);

  const stops = [{ path: 'greet.go', line: 5, end_line: 6, note: 'The `name`.' }, { path: 'other.go', note: 'Who calls it.' }];
  const first = await agent.ok('add_inquiry', { review_id, title: 'How does Hi greet?', summary: 'It adds a name.', numbered: true, stops });
  expect(first).toMatchObject({ title: 'How does Hi greet?', stops: 2, link });
  expect(await agent.no('add_inquiry', { review_id, title: 'X', summary: 'x', stops: [{ path: 'greet.go', line: 400, note: 'x' }] })).toContain('greet.go');
  expect(await agent.no('add_inquiry', { review_id, title: 'X', summary: '```mermaid\nflowchart LR\n  a -->\n```', stops })).toContain('Nothing was written');
  expect(await agent.no('add_inquiry', { review_id, title: 'X', summary: 'x', stops: [] })).not.toBe('');
  const second = await agent.ok('add_inquiry', { review_id, title: 'What is More?', summary: 'A stub.', stops: [stops[0]] });
  expect((await agent.ok('order_inquiries', { review_id, inquiry_ids: [second.inquiry_id] })).inquiries.map((q: Json) => q.title)).toEqual(['What is More?', 'How does Hi greet?']);
  expect(await agent.no('remove_inquiry', { review_id, inquiry_ids: [second.inquiry_id, 'nope'] })).toContain('nope');
  expect((await agent.ok('remove_inquiry', { review_id, inquiry_ids: [second.inquiry_id] })).inquiries).toEqual([{ id: first.inquiry_id, title: 'How does Hi greet?' }]);

  expect(await agent.ok('focus_review', { review_id, folds: [{ path: 'greet.go', line: 12, end_line: 15, why: 'a stub' }] })).toMatchObject({ folds: 1, lines: 4 });
  expect(await agent.no('focus_review', { review_id, folds: [{ path: 'greet.go', line: 1, why: 'x' }] })).toContain('greet.go');
  expect(await agent.ok('focus_review', { review_id, folds: [] })).toMatchObject({ folds: 0, lines: 0 });
  expect(await agent.ok('configure_review', { review_id, view: 'file' })).toMatchObject({ view: 'file' });
  expect(await agent.no('configure_review', { review_id, view: 'sideways' })).toContain('configure_review');

  const reviewer = await Reviewer.start(w);
  expect(reviewer.opened.review.focus).toMatchObject({ view: 'file', asked: 1 });
  const inquiry = reviewer.opened.review.inquiries[0];
  const ask = (on: object, body: string) => reviewer.say({ type: 'ask', snapshot_id: reviewer.snapshot_id, on, body });
  await ask({ type: 'note', on: { inquiry: inquiry.id, note: inquiry.stops[0].id } }, 'Who sets it?');
  await ask({ type: 'code', anchor: anchor(reviewer.opened, 'Hi', 6) }, 'Why plus?');
  const drafts = (await reviewer.review()).questions.map((q: Json) => q.id);
  expect(await agent.no('reply_to_followups', { review_id, replies: [{ followup_id: drafts[0], reply: 'Nobody.' }] })).not.toBe('');
  await reviewer.send('ask');
  const asked = await agent.ok('wait_for_review', { review_id });
  expect(asked.decision).toBe('asked');
  expect(asked.next).toContain('reply_to_followups');
  expect(asked.followups).toMatchObject([
    { followup_id: drafts[0], asks: 'Who sets it?', inquiry: 'How does Hi greet?', path: 'greet.go', line: 5, end_line: 6, note: 'The `name`.', earlier: [] },
    { followup_id: drafts[1], asks: 'Why plus?', path: 'greet.go', line: 6, side: 'new', code: '\treturn "hello " + name', earlier: [] },
  ]);
  expect(asked.followups[1].inquiry).toBeUndefined();
  // One reply that can't be written takes the other with it.
  expect(await agent.no('reply_to_followups', { review_id, replies: [{ followup_id: drafts[0], reply: 'Hi does.' }, { followup_id: 'q99', reply: 'x' }] })).toContain('q99');
  const replied = await agent.ok('reply_to_followups', { review_id, replies: [{ followup_id: drafts[0], reply: '`Hi` does.' }] });
  expect(replied).toMatchObject({ replied: 1, followups: [] });

  // A second question under the same note comes with what was said there, along with the reply to another.
  await ask({ type: 'note', on: { inquiry: inquiry.id, note: inquiry.stops[0].id } }, 'Always?');
  await reviewer.send('ask');
  const more = await agent.ok('reply_to_followups', { review_id, replies: [{ followup_id: drafts[1], reply: 'To join them.' }] });
  expect(more.followups).toMatchObject([{ asks: 'Always?', earlier: [{ asked: 'Who sets it?', reply: '`Hi` does.' }] }]);
  expect(more.message).toContain('Always?');
});

test('what is not there is said as the tool’s result', async () => {
  const w = world();
  const agent = await Agent.start(w);
  expect(await agent.no('open_review', { directory: join(w.dir, 'none') })).not.toBe('');
  expect(await agent.no('open_review', { base: 'nowhere' })).toContain('nowhere');
  expect(await agent.no('wait_for_review', { review_id: 'made-up' })).toContain('open_review');
  expect(await agent.no('wait_for_review', { review_id: '../../etc' })).toContain('open_review');
  expect(await agent.no('wait_for_review', {})).toContain('review_id');
  // Only an agent's own tools: there is none to approve, comment or allow with, and none is reached by name.
  for (const name of ['approve', 'raven.command', 'lsp.trust', 'share']) await agent.call(name).then((r) => expect(r.error).toBe(true), () => {});
});

test('a host that can show a link is asked to, once', async () => {
  const w = world();
  const agent = await Agent.start(w, { shows: true });
  const { review_id, link } = await agent.ok('open_review');
  expect(await agent.ok('wait_for_review', { review_id, timeout_seconds: 0 })).toMatchObject({ decision: 'none' });
  await agent.ok('wait_for_review', { review_id, timeout_seconds: 0 });
  expect(agent.shown).toEqual([link]);
});

/** A host that takes tasks. The SDK's client refuses one for an answer, so this one speaks for itself. */
class TaskHost extends Talk {
  constructor(w: World, ...args: string[]) { super(['mcp', ...args], { cwd: w.repo, env: w.env }); }
  async ask(method: string, params: object, takes = true): Promise<Json> {
    const id = this.id();
    const reply = this.heard(id, method);
    const _meta = {
      'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'tasks', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': takes ? { extensions: { [TASKS]: {} } } : {},
    };
    this.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, _meta } })}\n`);
    return reply;
  }
  async tool(name: string, args: object = {}, takes = true): Promise<Json> { return (await this.ask('tools/call', { name, arguments: args }, takes)).result; }
  async get(taskId: string): Promise<Json> { return (await this.ask('tasks/get', { taskId })).result; }
  async done(taskId: string): Promise<Json> {
    for (let i = 0; i < 60; i++) {
      const task = await this.get(taskId);
      if (task.status !== 'working') return task;
      await Bun.sleep(100);
    }
    throw new Error('the task went on');
  }
}

test('to a host that takes tasks a wait is one, and an answer is sent when the host comes for it', async () => {
  const w = world();
  const host = new TaskHost(w);
  const { review_id } = (await host.tool('open_review')).structuredContent;
  const task = await host.tool('wait_for_review', { review_id });
  expect(task).toMatchObject({ resultType: 'task', status: 'working', ttlMs: null, pollIntervalMs: 1000 });
  expect(task.content).toBeUndefined();
  expect(task.taskId).toStartWith(`${review_id}.`);
  expect((await host.tool('wait_for_review', { review_id })).structuredContent.message).toContain('runs on this review already');
  expect((await host.ask('tasks/get', { taskId: task.taskId }, false)).error.code).toBe(-32021);
  expect((await host.ask('tasks/get', { taskId: `${review_id}.nope` })).error.code).toBe(-32602);
  expect((await host.ask('tasks/update', { taskId: task.taskId, inputResponses: {} })).error).toBeUndefined();

  const reviewer = await Reviewer.start(w);
  await reviewer.waited(true);
  await reviewer.comment('Why?');
  await reviewer.send('comment');
  // Asked for again and again to say that somebody waits, it is still the reviewer's until the host asks.
  await Bun.sleep(1500);
  expect((await reviewer.review()).comments[0].sent).toBe(false);
  const ended = await host.done(task.taskId);
  expect(ended).toMatchObject({ status: 'completed', result: { resultType: 'complete', structuredContent: { decision: 'commented' } } });
  expect((await reviewer.review()).comments[0].sent).toBe(true);
  // Asked again, it says the same.
  expect(await host.get(task.taskId)).toEqual(ended);

  const stopped = await host.tool('wait_for_review', { review_id });
  await host.ask('tasks/cancel', { taskId: stopped.taskId });
  expect((await host.get(stopped.taskId)).status).toBe('cancelled');
  await reviewer.send('approve');
  expect((await host.done((await host.tool('wait_for_review', { review_id })).taskId)).result.structuredContent.decision).toBe('approved');
  const short = await host.tool('wait_for_review', { review_id, timeout_seconds: 1 });
  expect((await host.done(short.taskId)).result.structuredContent.decision).toBe('none');
  // One call that doesn't take a task is a call that waits.
  expect((await host.tool('wait_for_review', { review_id, timeout_seconds: 0 }, false)).structuredContent.decision).toBe('none');
});

test('explaining and replying are the wait themselves, and a new process takes one up', async () => {
  const w = world();
  const host = new TaskHost(w);
  const { review_id } = (await host.tool('open_review')).structuredContent;
  const told = await host.tool('add_inquiry', { review_id, title: 'Why?', summary: 'Because.', stops: [{ path: 'greet.go', line: 5, note: 'x' }] });
  expect(told.resultType).toBe('task');
  const reviewer = await Reviewer.start(w);
  const [inquiry] = reviewer.opened.review.inquiries;
  await reviewer.say({ type: 'ask', snapshot_id: reviewer.snapshot_id, on: { type: 'note', on: { inquiry: inquiry.id } }, body: 'Really?' });
  await reviewer.send('ask');
  // The host went away and came back: another process is asked about the old task.
  await host.end();
  const again = new TaskHost(w);
  const { result } = await again.done(told.taskId);
  expect(result.structuredContent).toMatchObject({ decision: 'asked', followups: [{ asks: 'Really?', summary: 'Because.' }] });
  expect(result.structuredContent.next).toContain('that call then waits, as a task');

  const reply = await again.tool('reply_to_followups', { review_id, replies: [{ followup_id: result.structuredContent.followups[0].followup_id, reply: 'Yes.' }] });
  expect(reply.resultType).toBe('task');
  await reviewer.send('approve');
  const ended = (await again.done(reply.taskId)).result.structuredContent;
  expect(ended).toMatchObject({ decision: 'approved', replied: 1 });
  expect(ended.message).toStartWith('Your reply is under its follow-up');
  expect(ended.message).toContain('What the user did after that');
});

test('--no-tasks and --wait', async () => {
  const w = world();
  const host = new TaskHost(w, '--no-tasks', '--wait', '0.02');
  const listed = await host.ask('tools/list', {});
  expect(JSON.stringify(listed)).not.toContain('as tasks');
  const { review_id } = (await host.tool('open_review')).structuredContent;
  const began = Date.now();
  expect((await host.tool('wait_for_review', { review_id })).structuredContent.decision).toBe('none');
  expect(Date.now() - began).toBeGreaterThan(900);
  expect((await host.ask('tasks/get', { taskId: `${review_id}.x` })).error.code).toBe(-32601);
  for (const wait of ['soon', '0', '-1', '9999']) {
    const r = Bun.spawnSync([RAVEN, 'mcp', '--wait', wait], { cwd: w.repo, env: w.env, stdin: 'ignore' });
    expect([wait, r.exitCode]).toEqual([wait, 2]);
  }
});
