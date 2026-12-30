// `raven mcp`: the tools an agent's host is offered, through a client of the same SDK. Most tests run
// the server in this process, joined to the client by a pair of in-memory transports, against a
// background process of their own; the last ones start the command and speak to it over its
// standard input and output, as a host does. That is also where a wait that runs as a task is
// tried on the wire; tasks.test.ts tries the waits themselves.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client, CLIENT_CAPABILITIES_META_KEY, InMemoryTransport, StreamableHTTPClientTransport, type JSONRPCMessage, type Transport } from '@modelcontextprotocol/client';
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { GONE } from '../src/ask.ts';
import { createServer, DEFAULT_WAIT_SECONDS, type ReviewLink } from '../src/mcp.ts';
import { TASKS_EXTENSION } from '../src/tasks.ts';
import type { Thread } from '@raven/protocol';
import { call, raven, repository, review, stopWorlds, until, world, type World } from './world.ts';

const BIN = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
/** The skill as it is kept in the repository, where `npx skills add` finds it. */
const SKILL_DIR = fileURLToPath(new URL('../../../skills/raven', import.meta.url));
const skillInRepo = () => readFileSync(`${SKILL_DIR}/SKILL.md`, 'utf8');
const clients: Client[] = [];
after(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  stopWorlds();
});

const MODERN = '2026-07-28';
/**
 * An agent's host, joined to a server made for it. A host of today opens with the handshake of the
 * 2025 revisions; with `modern`, it speaks the 2026-07-28 revision, which opens differently and
 * carries more with each request. The same tools serve both.
 */
async function host(w: World, cwd: string, tickMs = 15_000, modern = false, shows?: (url: string, message: string) => 'accept' | 'decline' | 'cancel'): Promise<Client> {
  const client = new Client({ name: 'raven-test-host', version: '1.0.0' }, {
    ...(modern ? { versionNegotiation: { mode: { pin: MODERN } } } : {}),
    // A host that can show the person a link says so, and shows it when a server asks.
    ...(shows ? { capabilities: { elicitation: { url: {} } } } : {}),
  });
  if (shows) {
    client.setRequestHandler('elicitation/create', async (request) => {
      const params = request.params as { mode?: string; url?: string; message: string };
      assert.equal(params.mode, 'url');
      return { action: shows(params.url!, params.message) };
    });
  }
  if (modern) {
    // In this process still: the server's own handler takes the place of the network.
    // A server is made for each request; as in `raven mcp`, what one request leaves for the next is shared.
    const links = new Map<string, ReviewLink>();
    const handler = createMcpHandler(() => createServer({ env: w.env, cwd, tickMs, links }));
    await client.connect(new StreamableHTTPClientTransport(new URL('http://raven.test/mcp'), { fetch: (input, init) => handler.fetch(new Request(input as string | URL, init)) }));
    assert.equal(client.getNegotiatedProtocolVersion(), MODERN);
  } else {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await (await createServer({ env: w.env, cwd, tickMs })).connect(serverSide);
    await client.connect(clientSide);
  }
  clients.push(client);
  return client;
}
interface Opened { review_id: string; link: string; local_url: string; tailnet_url?: string; title: string; base?: string; head?: string; files?: number; additions?: number; deletions?: number; already_open: boolean; browser_opened: boolean; notes: string[]; next: string }
interface Followup { followup_id: string; asks: string; author?: string; inquiry: string; path?: string; line?: number; end_line?: number; note?: string; note_author?: string; code?: string; summary?: string; gone?: boolean; earlier: Array<{ asked: string; reply?: string }> }
interface Answered { decision: 'commented' | 'approved' | 'asked' | 'none'; message: string; comments: Array<Record<string, unknown>>; followups?: Followup[]; link?: string; next?: string }
const textOf = (result: { content: Array<{ type: string; text?: string }> }) => result.content.map((c) => c.text ?? '').join('\n');
/** Where a page is, taken from its link: what the calls a page makes need. */
const pageAt = (link: string) => {
  const m = /^http:\/\/127\.0\.0\.1:(\d+)(\/r\/[\w-]+)\/\?t=([\w-]+)$/.exec(link);
  assert.ok(m, `a link to a page on this machine: ${link}`);
  return { port: Number(m[1]), base: m[2]!, token: m[3]! };
};
const open = async (client: Client, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name: 'open_review', arguments: args });
  assert.ok(!result.isError, textOf(result));
  return { result, opened: result.structuredContent as unknown as Opened };
};
const wait = async (client: Client, id: string, seconds?: number) => {
  const result = await client.callTool({ name: 'wait_for_review', arguments: { review_id: id, ...(seconds === undefined ? {} : { timeout_seconds: seconds }) } }, { timeout: 60_000 });
  assert.ok(!result.isError, textOf(result));
  return { result, answered: result.structuredContent as unknown as Answered };
};
const state = async (at: ReturnType<typeof pageAt>) => (await call(at, '/api/answers')).json;
/** Writes a comment on the page, as the reviewer does, and returns the open change's id. */
const write = async (at: ReturnType<typeof pageAt>, body: string) => {
  const id = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  await call(at, '/api/rpc/comment.upsert', { changeSetId: id, anchor: { path: 'a.go', side: 'new', line: 5 }, body });
  return id;
};

test('the server says what it is for, and offers two tools that say how they go together', async () => {
  const w = await world('', false);
  const client = await host(w, repository().dir);
  assert.equal(client.getServerVersion()?.name, 'raven');
  assert.match(client.getInstructions() ?? '', /^raven shows a person a review of the changes in a checkout, in their browser.*\n1\. Call open_review.*\n2\. Call wait_for_review.*\n.*Never open the link or answer the review yourself\.\nTo explain a change to the user.*\nThe skill "raven" that this server offers \(the resource skill:\/\/raven\/SKILL\.md\) says the rest:/s);

  assert.match(client.getInstructions() ?? '', /\n2\. Call wait_for_review .* call it again\. On a host that runs it as a task, the call comes back at once and the host brings you the answer when it is given: then do not call again\.\n/);

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['open_review', 'wait_for_review', 'reply_to_followups', 'describe_review', 'add_inquiry', 'remove_inquiry', 'order_inquiries', 'check_diagram', 'focus_review', 'configure_review']);
  const [opens, waits] = tools as [typeof tools[number], typeof tools[number]];
  assert.match(opens.description ?? '', /^Opens the review of a checkout for the user and returns the link to its page\..*Write the link in your reply to the user \(they see your reply, not tool results\), then call wait_for_review with the review_id.*Do not open the link or answer the review yourself\./s);
  assert.deepEqual(Object.keys((opens.inputSchema as { properties: object }).properties), ['directory', 'base', 'head', 'title']);
  assert.deepEqual((opens.inputSchema as { required?: string[] }).required ?? [], [], 'a call with nothing means the folder the server was started in');
  assert.deepEqual(opens.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  assert.ok(new RegExp(`On any other host it waits up to timeout_seconds \\(default ${DEFAULT_WAIT_SECONDS}\\)\\. When nobody has answered by then, decision is "none"`).test(waits.description ?? ''), waits.description);
  assert.match(waits.description ?? '', /On a host that runs tools as tasks, the call comes back at once with a task, and the host brings you the answer when the user gives it: do not call again/);
  assert.deepEqual((waits.inputSchema as { required?: string[] }).required, ['review_id']);
  assert.deepEqual(waits.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  for (const tool of tools) assert.ok(tool.title && tool.outputSchema, `${tool.name} has a title and says what it returns`);
  // The default is under the minute after which a host that is not told otherwise gives up on a call.
  assert.ok(DEFAULT_WAIT_SECONDS < 60);
});

test('the skill in the repository is one file in the Agent Skills format, in the folder that carries its name', () => {
  // What `npx skills add` and every host that lists skills go by.
  assert.deepEqual(readdirSync(SKILL_DIR), ['SKILL.md'], 'one file: what is built into the command is the whole skill');
  const text = skillInRepo();
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(frontmatter, 'it begins with frontmatter');
  const field = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(frontmatter[1]!)?.[1] ?? '';
  assert.equal(field('name'), 'raven');
  assert.ok(field('description').length > 0 && field('description').length <= 1024, `a description of ${field('description').length} characters`);
  assert.ok(field('compatibility').length <= 500);
  assert.ok(text.split('\n').length < 500, 'short enough to be read whole');
  // It teaches both ways in, by the names an agent will meet.
  for (const name of ['open_review', 'wait_for_review', 'raven review', 'raven share', 'raven import']) assert.ok(text.includes(`\`${name}`), `it speaks of ${name}`);
});

for (const modern of [false, true]) test(`the server hands a host its skill over MCP, word for word as it is in the repository (${modern ? 'the 2026-07-28 revision' : 'the 2025 revisions'})`, async () => {
  const w = await world('', false);
  const client = await host(w, repository().dir, 15_000, modern);
  const skills = new SkillsClient(client);
  assert.equal(skills.supported, true, 'the server says it offers skills');
  // Listed first: a host shows the name and the description, and fetches nothing else until the skill is wanted.
  const { skills: listed } = await skills.list();
  assert.deepEqual(listed.map((s) => s.uri), ['skill://raven/SKILL.md']);
  const skill = listed[0]!;
  assert.equal(skill.frontmatter.name, 'raven');
  assert.match(String(skill.frontmatter.description), /^Ask the user to look over a code change in raven, a review page that opens in their browser/);
  assert.equal(skill.frontmatter.license, 'MIT');
  assert.ok(Array.isArray(skill.resources) && skill.resources.length === 1 && skill.resources[0]!.uri === skill.uri, 'the skill is its one file');
  assert.deepEqual((await skills.get(skill.uri)).skill, skill);
  // Read when wanted, and checked by the host's side against what was listed: the size, the digest, the frontmatter.
  const file = await skills.read(skill);
  assert.deepEqual([file.verified, file.mimeType, file.text], [true, 'text/markdown', skillInRepo()]);
  assert.match(file.body ?? '', /^\n?# Driving raven\n/);
  // It is an ordinary resource too, for a host that reads resources and knows nothing of skills.
  const read = await client.readResource({ uri: skill.uri });
  assert.equal((read.contents[0] as { text?: string }).text, skillInRepo());
  // What the server says of itself points at the skill, and the skill names the tools this server has.
  assert.match(client.getInstructions() ?? '', /The skill "raven" that this server offers \(the resource skill:\/\/raven\/SKILL\.md\) says the rest/);
  // And it is among the resources the server lists, by its name and description, for a host that lists those.
  const { resources } = await client.listResources();
  assert.deepEqual(resources.map((r) => [r.uri, r.name, r.mimeType, r.description]), [[skill.uri, 'raven', 'text/markdown', skill.frontmatter.description]]);
  for (const tool of (await client.listTools()).tools) assert.ok(file.text!.includes(`\`${tool.name}\``), `the skill speaks of ${tool.name}`);
});

test('open_review gives the page of a checkout, and the same page when asked again', async () => {
  const w = await world('', false);
  const repo = repository();
  const client = await host(w, repo.dir);

  const { result, opened } = await open(client, { directory: repo.dir, base: 'base', title: 'Count twice' });
  const at = pageAt(opened.link);
  assert.deepEqual(
    [opened.local_url, opened.tailnet_url, opened.title, opened.base, opened.head, opened.files, opened.additions, opened.deletions, opened.already_open, opened.browser_opened, opened.notes],
    [opened.link, undefined, 'Count twice', 'base', 'the working tree', 1, 2, 0, false, false, []],
  );
  assert.equal(at.base, `/r/${opened.review_id}`, 'the id names the page');
  // What to do next is in the record too: some hosts show an agent the record and not the text.
  assert.equal(opened.next, `Write this link in your reply to the user now, on a line of its own, and say the review is waiting for them there: they see your reply, not this result. Only then call wait_for_review with review_id "${opened.review_id}". Do not open the link or answer the review yourself.`);
  assert.equal(textOf(result), [
    'The review of "Count twice" is open: 1 file, +2 -0 against base.',
    'Give the user this link, and tell them the review is waiting for them there:',
    opened.link,
    'It is an address on the machine raven runs on.',
    `Do not open the link or answer the review yourself. Then call wait_for_review with review_id "${opened.review_id}" to wait for their answer.`,
  ].join('\n'));
  // The page is there, and nobody is said to wait on it: asking where a page is is not waiting. An
  // agent that takes follow-ups has it, so the page offers them.
  assert.deepEqual(await state(at), { waiting: false, who: 'A command', followups: true });

  const again = await open(client, { directory: repo.dir, base: 'base' });
  assert.deepEqual([again.opened.review_id, again.opened.link, again.opened.already_open], [opened.review_id, opened.link, true]);
  // Saying "the working tree" is saying nothing new: it is the same page, not a second one for the same checkout.
  const named = await open(client, { directory: repo.dir, base: 'base', head: 'WORKTREE' });
  assert.deepEqual([named.opened.review_id, named.opened.already_open], [opened.review_id, true]);
  assert.match(textOf(again.result), /^The review of "Count twice" is open: 1 file, \+2 -0 against base\. It was open already: this is the same page as before\.\n/);
  // It is the page the command gives for that checkout too: one page for a checkout, whoever asks.
  const status = JSON.parse(raven(w, 'background', 'status', '--json').stdout) as { sessions: Array<{ id: string }> };
  assert.deepEqual(status.sessions.map((s) => s.id), [opened.review_id]);

  // The checkout moves on between one ask and the next: asked again, the review is described as it stands now.
  repo.write({ 'a.go': 'package app\n\nfunc One() int { return 1 }\n\nfunc Two() int { return One() + One() }\n\nfunc Three() int { return 3 }\n' });
  const later = await open(client, { directory: repo.dir, base: 'base' });
  assert.deepEqual([later.opened.review_id, later.opened.already_open, later.opened.files, later.opened.additions], [opened.review_id, true, 1, 4]);

  // With no folder named, it is the one the server was started in.
  const here = await open(await host(w, repo.dir));
  assert.equal(here.opened.title, 'feature');
  // What cannot be opened is said as the tool's result, for the agent to read.
  const nowhere = await client.callTool({ name: 'open_review', arguments: { directory: w.home } });
  assert.equal(nowhere.isError, true);
  assert.match(textOf(nowhere), /not a git repository/i);
});

test('wait_for_review returns the answer: that nobody has answered yet, the comments, or approval', async () => {
  const w = await world('', false);
  const repo = repository();
  const client = await host(w, repo.dir);
  const { opened } = await open(client, { base: 'base', title: 'Count twice' });
  const at = pageAt(opened.link);

  // Nobody has answered: said in a sentence, with where the page still is.
  const none = await wait(client, opened.review_id, 0);
  assert.deepEqual(none.answered, {
    decision: 'none', comments: [], link: opened.link,
    message: `Nobody has answered the review of "Count twice" yet. It is still open at ${opened.link}. Call wait_for_review again to keep waiting: an answer given meanwhile is kept.`,
  });
  assert.equal(textOf(none.result), none.answered.message);
  assert.ok(await until(async () => (await state(at)).waiting === false), 'a call that ended is not waiting any more');

  // While a call waits, the page says who does. The comments sent then are the call's result.
  const waiting = wait(client, opened.review_id, 30);
  assert.ok(await until(async () => (await state(at)).waiting === true));
  assert.deepEqual(await state(at), { waiting: true, who: 'An agent', followups: true });
  const id = await write(at, 'Why two calls?');
  assert.deepEqual((await call(at, '/api/send', { changeSetId: id })).json, { sent: 1, delivered: true, closed: false });
  const { result, answered } = await waiting;
  assert.equal(answered.decision, 'commented');
  assert.match(answered.message, /^Review comments on the working tree \(against base\): 1 comment in 1 file\.\n\n## a\.go\n\n- line 5, in Two:\n/);
  assert.match(answered.message, /\n {2}Why two calls\?$/);
  assert.equal(textOf(result), answered.message);
  assert.deepEqual(answered.comments, [{ path: 'a.go', line: 5, side: 'new', body: 'Why two calls?', quote: 'func Two() int { return One() + One() }' }]);
  assert.equal(answered.link, opened.link);
  // The agent has them: they count as sent, and nobody waits.
  const review = (await call(at, '/api/rpc/review.get', { changeSetId: id })).json as { comments: Array<{ sent: boolean }> };
  assert.deepEqual(review.comments.map((c) => c.sent), [true]);
  assert.deepEqual(await state(at), { waiting: false, who: 'A command', followups: true });

  // Approval given while nobody waits is kept, and is the next call's result at once, even one that will not wait.
  assert.equal((await call(at, '/api/approve', { changeSetId: id })).json.delivered, false);
  assert.equal((await state(at)).ready, 'approval');
  const approved = await wait(client, opened.review_id, 0);
  assert.deepEqual(approved.answered, { decision: 'approved', message: 'The reviewer approved this change with no comments.', comments: [], link: opened.link });
  assert.equal((await state(at)).ready, undefined);
});

for (const modern of [false, true]) test(`an answer is not lost when the caller stops waiting, and a caller that asked to hear is told the wait goes on (${modern ? 'the 2026-07-28 revision' : 'the 2025 revisions'})`, async () => {
  const w = await world('', false);
  const repo = repository();
  const client = await host(w, repo.dir, 40, modern);
  const { opened } = await open(client, { base: 'base' });
  const at = pageAt(opened.link);

  // The host gives up on the call. Its server stops waiting, so the page stops saying somebody does.
  const gaveUp = new AbortController();
  const dropped = client.callTool({ name: 'wait_for_review', arguments: { review_id: opened.review_id, timeout_seconds: 60 } }, { signal: gaveUp.signal });
  assert.ok(await until(async () => (await state(at)).waiting === true));
  gaveUp.abort();
  await assert.rejects(dropped);
  assert.ok(await until(async () => (await state(at)).waiting === false), 'nobody waits once the call was dropped');
  // The reviewer answers with nobody waiting: the answer is kept, and the next call has it.
  const id = await write(at, 'Kept for whoever asks next.');
  assert.deepEqual((await call(at, '/api/send', { changeSetId: id })).json, { sent: 1, delivered: false, closed: false });
  const { answered } = await wait(client, opened.review_id);
  assert.deepEqual([answered.decision, answered.comments.map((c) => c.body)], ['commented', ['Kept for whoever asks next.']]);

  // A caller that asked for progress hears, while it waits, that the wait goes on.
  const heard: Array<{ progress: number; total?: number; message?: string }> = [];
  const quiet = await client.callTool({ name: 'wait_for_review', arguments: { review_id: opened.review_id, timeout_seconds: 1 } }, { onprogress: (p) => heard.push(p) });
  assert.equal((quiet.structuredContent as unknown as Answered).decision, 'none');
  assert.ok(heard.length >= 3, `told several times in a second: ${heard.length}`);
  assert.ok(heard.every((p) => p.message === `Waiting for the review of "feature" to be answered, at ${opened.link}` && p.total !== undefined && p.progress <= p.total));
  assert.deepEqual(heard.map((p) => p.progress), [...heard.map((p) => p.progress)].sort((a, b) => a - b), 'the seconds waited never go back');
});

for (const modern of [false, true]) {
  test(`a host that can show a link is asked to show the review's, once, before the first wait (${modern ? '2026-07-28' : '2025'} revision)`, async () => {
    const w = await world('', false);
    const repo = repository();
    const shown: Array<{ url: string; message: string }> = [];
    const client = await host(w, repo.dir, 15_000, modern, (url, message) => {
      shown.push({ url, message });
      return 'accept';
    });
    const { opened } = await open(client, { base: 'base', title: 'Count twice' });
    assert.deepEqual(shown, [], 'opening shows nothing: the agent is to give the link first');

    // The first wait has the host show the link, then waits as ever.
    assert.equal((await wait(client, opened.review_id, 0)).answered.decision, 'none');
    assert.deepEqual(shown, [{ url: opened.link, message: 'Your review of "Count twice" is waiting for you at this page. Your comments, or your approval, go back to the agent.' }]);
    // Once: the next wait, and a review opened again, do not show it again.
    await wait(client, opened.review_id, 0);
    await open(client, { base: 'base' });
    await wait(client, opened.review_id, 0);
    assert.equal(shown.length, 1);

    // A person who declines the link still has their review: the wait goes on, and the answer comes back.
    const other = repository();
    const declining = await host(w, other.dir, 15_000, modern, () => 'decline');
    const second = await open(declining, { base: 'base' });
    const waiting = wait(declining, second.opened.review_id, 30);
    const at = pageAt(second.opened.link);
    await until(async () => (await state(at)).waiting === true);
    await call(at, '/api/send', { changeSetId: await write(at, 'Name this better.') });
    assert.equal((await waiting).answered.decision, 'commented');

    // A host that cannot show a link is never asked.
    const plain = await host(w, repository().dir, 15_000, modern);
    const third = await open(plain, { base: 'base' });
    assert.equal((await wait(plain, third.opened.review_id, 0)).answered.decision, 'none');
  });
}

test('a review that is gone, and a call that is not one, are said as the tool\'s result', async () => {
  const w = await world('', false);
  const repo = repository();
  const client = await host(w, repo.dir);
  const gone = 'That review is not open any more: the background process has ended or closed it since. Call open_review again; the reviewer\'s marks and comments are kept.';
  // No background process runs yet: waiting starts none, since there is nothing it could wait on.
  const before = await client.callTool({ name: 'wait_for_review', arguments: { review_id: 'never-opened' } });
  assert.deepEqual([before.isError, textOf(before)], [true, gone]);
  assert.match(raven(w, 'background', 'status').stdout, /^The background process is not running\./);
  // One runs, and has no review of that name.
  const { opened } = await open(client, { base: 'base' });
  const unknown = await client.callTool({ name: 'wait_for_review', arguments: { review_id: `${opened.review_id}x` } });
  assert.equal(unknown.isError, true);
  assert.equal(textOf(unknown), GONE, 'in the words of the tools: it says what to call');
  // A call without what it needs is refused before it reaches raven.
  const empty = await client.callTool({ name: 'wait_for_review', arguments: {} });
  assert.equal(empty.isError, true);
  assert.match(textOf(empty), /review_id/);
});

// A host of today opens with the handshake of the 2025 revisions; the 2026-07-28 revision opens
// differently and carries more with each request. The command serves both from the same tools.
for (const [era, revision] of [['a host of the 2025 revisions', undefined], ['a host of the 2026-07-28 revision', '2026-07-28']] as const) test(`raven mcp serves the same tools on its standard input and output to ${era}, and ends when its host does`, async () => {
  const w = await world('', false);
  const repo = repository();
  const said: string[] = [];
  const transport = new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp', '--wait', '2'], env: w.env, cwd: repo.dir, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk: Buffer) => said.push(chunk.toString()));
  const client = new Client({ name: 'raven-test-host', version: '1.0.0' }, revision ? { versionNegotiation: { mode: { pin: revision } } } : {});
  // Anything but protocol on the server's standard output would end the session here.
  transport.onerror = (err) => assert.fail(`the server said something that is not protocol: ${err.message}`);
  await client.connect(transport);
  try {
    if (revision) assert.equal(client.getNegotiatedProtocolVersion(), revision);
    else assert.match(client.getNegotiatedProtocolVersion() ?? '', /^2025-/);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), ['open_review', 'wait_for_review', 'reply_to_followups', 'describe_review', 'add_inquiry', 'remove_inquiry', 'order_inquiries', 'check_diagram', 'focus_review', 'configure_review']);
    // The skill comes over the same wire.
    const offered = new SkillsClient(client);
    assert.equal((await offered.read((await offered.list()).skills[0]!)).text, skillInRepo());
    // --wait is the wait of a call that does not say: two minutes here.
    assert.match(tools[1]!.description ?? '', /On any other host it waits up to timeout_seconds \(default 120\)\./);
    // The folder the command was started in is the checkout it means.
    const { opened } = await open(client, { base: 'base' });
    assert.equal(opened.title, 'feature');
    const at = pageAt(opened.link);
    const heard: number[] = [];
    const waiting = client.callTool({ name: 'wait_for_review', arguments: { review_id: opened.review_id } }, { onprogress: (p) => heard.push(p.progress) });
    assert.ok(await until(async () => (await state(at)).waiting === true));
    const id = await write(at, 'Over the wire.');
    await call(at, '/api/send', { changeSetId: id });
    assert.equal(((await waiting).structuredContent as unknown as Answered).comments[0]!.body, 'Over the wire.');
    assert.deepEqual(heard, [], 'answered before the first quarter minute: there was nothing to say meanwhile');
    // The host goes away with a call still waiting: the server ends, and the page hears that nobody waits.
    void client.callTool({ name: 'wait_for_review', arguments: { review_id: opened.review_id } }).catch(() => {});
    assert.ok(await until(async () => (await state(at)).waiting === true));
    const pid = transport.pid!;
    await client.close();
    assert.ok(await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }), 'the server process ended with its host');
    assert.ok(await until(async () => (await state(at)).waiting === false));
    assert.deepEqual(said, [], 'and it had nothing to say on standard error either');
  } finally {
    await client.close().catch(() => {});
  }
});

/**
 * A host that takes tasks, on the 2026-07-28 revision, with the command as its server. The SDK's
 * client does the talking it knows (the opening, the tools); a task for an answer is something it
 * refuses, so those calls go past it, raw, carrying what its own requests carry plus the word that
 * this host takes tasks.
 */
async function taskHost(w: World, cwd: string, ...args: string[]) {
  const inner = new StdioClientTransport({ command: process.execPath, args: [BIN, 'mcp', ...args], env: w.env, cwd, stderr: 'pipe' });
  const takers = new Map<string, (message: Record<string, unknown>) => void>();
  let envelope: Record<string, unknown> | undefined;
  const outer: Transport = {
    start: () => inner.start(),
    close: () => inner.close(),
    send: (message) => {
      const meta = (message as { params?: { _meta?: Record<string, unknown> } }).params?._meta;
      if (meta?.[CLIENT_CAPABILITIES_META_KEY]) envelope ??= meta;
      return inner.send(message);
    },
  };
  inner.onmessage = (message) => {
    const id = (message as { id?: unknown }).id;
    const taker = typeof id === 'string' ? takers.get(id) : undefined;
    if (!taker) return outer.onmessage?.(message);
    takers.delete(id as string);
    taker(message as unknown as Record<string, unknown>);
  };
  inner.onclose = () => outer.onclose?.();
  inner.onerror = (err) => outer.onerror?.(err);
  const client = new Client({ name: 'raven-test-host', version: '1.0.0' }, { versionNegotiation: { mode: { pin: MODERN } } });
  await client.connect(outer);
  clients.push(client);
  await client.listTools();
  assert.ok(envelope, 'a request of the client carried what every request of this revision carries');
  let n = 0;
  /** One request past the client: resolves with the whole answer, its result or its error. */
  const raw = (method: string, params: Record<string, unknown>, tasks = true) => new Promise<{ result?: Record<string, unknown>; error?: { code: number; message: string; data?: unknown } }>((resolve) => {
    const id = `raw-${++n}`;
    takers.set(id, resolve as (message: Record<string, unknown>) => void);
    const declared = { ...(envelope![CLIENT_CAPABILITIES_META_KEY] as object), ...(tasks ? { extensions: { [TASKS_EXTENSION]: {} } } : {}) };
    void inner.send({ jsonrpc: '2.0', id, method, params: { ...params, _meta: { ...envelope, [CLIENT_CAPABILITIES_META_KEY]: declared } } } as JSONRPCMessage);
  });
  return { client, raw };
}

test('to a host that takes tasks the wait is a task: answered at once, asked about, and done when the reviewer answers', async () => {
  const w = await world('', false);
  const repo = repository();
  const { client, raw } = await taskHost(w, repo.dir);
  // The server says it speaks tasks, beside skills.
  assert.deepEqual(Object.keys(client.getServerCapabilities()?.extensions ?? {}).sort(), ['io.modelcontextprotocol/skills', TASKS_EXTENSION]);
  assert.deepEqual(client.getServerCapabilities()?.extensions?.[TASKS_EXTENSION], {});

  // Opening is a call like any other: the link has to come back with it.
  const { opened } = await open(client, { base: 'base', title: 'Count twice' });
  const at = pageAt(opened.link);
  // Waiting, asked by a host that takes tasks, comes back at once: a task, and nothing of an answer yet.
  const started = (await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id } })).result!;
  const taskId = String(started.taskId);
  assert.deepEqual(
    [started.resultType, started.status, started.statusMessage, started.ttlMs, started.pollIntervalMs, started.content, started.result],
    ['task', 'working', `Waiting for the review of "Count twice" to be answered at ${opened.link}`, null, 1000, undefined, undefined],
  );
  assert.match(taskId, new RegExp(`^${opened.review_id}\\.[\\w-]{12}$`));
  assert.ok(!Number.isNaN(Date.parse(String(started.createdAt))) && !Number.isNaN(Date.parse(String(started.lastUpdatedAt))));
  assert.deepEqual(await state(at), { waiting: true, who: 'An agent', followups: true });
  // The host asks how it stands: still waiting.
  const waitingStill = (await raw('tasks/get', { taskId })).result!;
  assert.deepEqual([waitingStill.resultType, waitingStill.taskId, waitingStill.status, waitingStill.result], ['complete', taskId, 'working', undefined]);
  // A wait asks its host for nothing: an answer to nothing is taken, and changes nothing.
  assert.deepEqual((await raw('tasks/update', { taskId, inputResponses: {} })).result?.resultType, 'complete');

  // The reviewer answers; the host's next question finds the task done, with the tool's own result in it.
  const change = await write(at, 'Why two calls?');
  const sending = call(at, '/api/send', { changeSetId: change });
  let done: Record<string, unknown> = {};
  assert.ok(await until(async () => (done = (await raw('tasks/get', { taskId })).result!).status === 'completed'));
  const result = done.result as { resultType: string; content: Array<{ type: string; text: string }>; structuredContent: Answered; isError?: boolean };
  // As a call would have returned it on this revision, where every result says what kind it is.
  assert.deepEqual([done.resultType, done.statusMessage, result.resultType], ['complete', 'The wait is over.', 'complete']);
  assert.match(result.content[0]!.text, /^Review comments on the working tree \(against base\): 1 comment in 1 file\.\n\n## a\.go\n\n- line 5, in Two:\n/);
  assert.deepEqual([result.structuredContent.decision, result.structuredContent.comments, result.structuredContent.link, result.isError], ['commented', [{ path: 'a.go', line: 5, side: 'new', body: 'Why two calls?', quote: 'func Two() int { return One() + One() }' }], opened.link, undefined]);
  assert.equal(result.structuredContent.message, result.content[0]!.text);
  // The page heard that its answer arrived, and the comment counts as sent.
  assert.equal((await sending).json.delivered, true);
  assert.deepEqual(((await call(at, '/api/rpc/review.get', { changeSetId: change })).json as { comments: Array<{ sent: boolean }> }).comments.map((c) => c.sent), [true]);

  // A wait that is cancelled says so, and where the review still is.
  const second = String((await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id } })).result!.taskId);
  assert.notEqual(second, taskId, 'each wait is a task of its own');
  assert.deepEqual((await raw('tasks/cancel', { taskId: second })).result?.resultType, 'complete');
  const cancelled = (await raw('tasks/get', { taskId: second })).result!;
  assert.deepEqual([cancelled.status, cancelled.statusMessage], ['cancelled', `Stopped waiting. The review stays open at ${opened.link}, and an answer given there is kept for the next call.`]);
  assert.ok(await until(async () => (await state(at)).waiting === false));

  // A call can still ask for an end: the task is then over with "nobody has answered yet".
  const brief = String((await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id, timeout_seconds: 1 } })).result!.taskId);
  assert.ok(await until(async () => (done = (await raw('tasks/get', { taskId: brief })).result!).status === 'completed'));
  assert.equal((done.result as { structuredContent: Answered }).structuredContent.decision, 'none');

  // What is no task: a review that is not open is the tool's own failure, said at once; a task nobody knows is an error of the protocol.
  const noReview = (await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: 'never-opened' } })).result!;
  assert.deepEqual([noReview.resultType, noReview.isError, noReview.content], ['complete', true, [{ type: 'text', text: GONE }]]);
  const unknown = await raw('tasks/get', { taskId: 'never-opened.abcdefgh' });
  assert.deepEqual([unknown.result, unknown.error?.code, unknown.error?.message], [undefined, -32602, 'There is no task of that id here.']);
  assert.equal((await raw('tasks/cancel', { taskId: 'nothing' })).error?.code, -32602);
  assert.equal((await raw('tasks/update', { taskId: 'nothing', inputResponses: {} })).error?.code, -32602);
  // Tasks are spoken of only with a host that takes them: any other is told what it would have to say.
  for (const [method, params] of [['tasks/get', { taskId }], ['tasks/cancel', { taskId }], ['tasks/update', { taskId, inputResponses: {} }]] as const) {
    const refused = await raw(method, params, false);
    assert.deepEqual([refused.result, refused.error?.code, refused.error?.data], [undefined, -32021, { requiredCapabilities: { extensions: { [TASKS_EXTENSION]: {} } } }], method);
  }

  // Only a call that says its host takes tasks is answered with one. The same host, not saying so, gets a call that waits.
  const plain = (await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id, timeout_seconds: 0 } }, false)).result!;
  assert.deepEqual([plain.resultType, (plain.structuredContent as Answered).decision, plain.taskId], ['complete', 'none', undefined]);
  assert.equal((await wait(client, opened.review_id, 0)).answered.decision, 'none');
  // Opening never becomes a task, whoever asks.
  const reopened = (await raw('tools/call', { name: 'open_review', arguments: { base: 'base' } })).result!;
  assert.deepEqual([reopened.resultType, (reopened.structuredContent as Opened).review_id, reopened.taskId], ['complete', opened.review_id, undefined]);

  // The host goes away with a wait still on: the page hears that nobody waits.
  await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id } });
  assert.ok(await until(async () => (await state(at)).waiting === true));
  await client.close();
  assert.ok(await until(async () => (await state(at)).waiting === false));
});

test('add_inquiry writes an explanation into an open review, checked against the checkout, and asks for no answer', async () => {
  const w = await world('', false);
  const repo = repository();
  const client = await host(w, repo.dir);
  const { opened } = await open(client, { base: 'base' });
  const at = pageAt(opened.link);
  const change = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  const kept = async () => ((await call(at, '/api/rpc/notes.get', { changeSetId: change })).json as { inquiries: Array<{ id: string; title: string; summary?: string; numbered?: boolean; author: string; stops: Array<{ id: string; path: string; line?: number; endLine?: number; body: string; quote?: string; stale?: boolean }> }> }).inquiries;
  const add = (args: Record<string, unknown>) => client.callTool({ name: 'add_inquiry', arguments: { review_id: opened.review_id, ...args } });

  const tool = (await client.listTools()).tools.find((t) => t.name === 'add_inquiry')!;
  assert.match(tool.description ?? '', /^Writes an explanation into a review that open_review opened.*This explains; it is not a review comment and asks nothing of the user\. Do not wait for an answer to it\. The user may ask follow-ups under its notes and its summary: they come through wait_for_review\. On a host that runs tools as tasks, the call is that wait: .* do not call wait_for_review besides\.$/s);
  assert.match(client.getInstructions() ?? '', /\nTo explain a change to the user .* call open_review, then describe_review .* and call add_inquiry/);

  // What the review holds, to write about: its files, and the changed declarations with their lines.
  const described = await client.callTool({ name: 'describe_review', arguments: { review_id: opened.review_id } });
  assert.ok(!described.isError, textOf(described));
  assert.deepEqual(described.structuredContent, {
    title: 'feature', base: 'base', head: 'the working tree', link: opened.link, inquiries: [], focus: { folds: 0, view: 'focus', by: 'settings' },
    files: [{ path: 'a.go', status: 'modified', additions: 2, deletions: 0, units: [{ name: 'Two', kind: 'func', lines: [5, 5] }], added: [[4, 5]], removed: [] }],
  });
  assert.equal(textOf(described), 'The review of "feature" compares the working tree against base: 1 file.\na.go (modified, +2 -0): Two 5-5; adds 4-5\nIt opens in the focus view (the user\'s settings).');
  assert.deepEqual([(await client.callTool({ name: 'describe_review', arguments: { review_id: 'never-opened' } })).isError, (await client.listTools()).tools.find((t) => t.name === 'describe_review')!.annotations?.readOnlyHint], [true, true]);

  // Three stops: lines of a changed file, a file as a whole, and a file the change did not touch.
  const first = await add({ title: 'How Two counts', summary: 'It calls `One` twice.', stops: [
    { path: 'a.go', line: 5, note: '`Two` adds `One` to itself.' },
    { path: './a.go', note: 'The whole package is this file.' },
    { path: 'go.mod', line: 1, end_line: 1, note: 'The module it belongs to.' },
  ] });
  assert.ok(!first.isError, textOf(first));
  const said = first.structuredContent as { inquiry_id: string; title: string; stops: number; link: string; message: string };
  assert.deepEqual([said.title, said.stops, said.link], ['How Two counts', 3, opened.link]);
  assert.match(said.message, /^"How Two counts" is in the review of "feature" as a line of inquiry with 3 stops\. Tell the user it is there to walk, .* there is no answer to wait for\. They may ask follow-ups under its notes, though: when they say they have, call wait_for_review, which brings them\.$/);
  const [q] = await kept();
  assert.deepEqual([q!.id, q!.title, q!.summary, q!.author, q!.numbered], [said.inquiry_id, 'How Two counts', 'It calls `One` twice.', 'An agent', undefined]);
  assert.deepEqual(q!.stops.map((s) => [s.path, s.line, s.endLine, s.body, s.quote, s.stale]), [
    ['a.go', 5, undefined, '`Two` adds `One` to itself.', 'func Two() int { return One() + One() }', undefined],
    ['a.go', undefined, undefined, 'The whole package is this file.', undefined, undefined],
    ['go.mod', 1, undefined, 'The module it belongs to.', 'module example.test/app', undefined],
  ]);
  // Nobody waits, and nothing is to be answered: an explanation is no comment.
  assert.deepEqual([await state(at), ((await call(at, '/api/rpc/review.get', { changeSetId: change })).json as { comments: unknown[] }).comments], [{ waiting: false, who: 'A command', followups: true }, []]);

  // Written again under the same title, it is replaced, and keeps its name; another title is another one.
  // Written as steps, each note shows its number.
  assert.match(String((tool.inputSchema.properties as Record<string, { description?: string }>)['numbered']?.description), /^True when the stops are steps to follow in order/);
  await add({ title: 'How Two counts', summary: 'In steps.', numbered: true, stops: [{ path: 'a.go', line: 3, note: 'It starts at `One`.' }] });
  assert.equal((await kept())[0]!.numbered, true);
  await add({ title: 'Where the module is named', summary: 'In `go.mod`.', stops: [{ path: 'go.mod', note: 'Here.' }] });
  assert.deepEqual((await kept()).map((x) => [x.id, x.title, x.stops.length]), [[said.inquiry_id, 'How Two counts', 1], [(await kept())[1]!.id, 'Where the module is named', 1]]);

  // A stop that is not there is refused by name, and nothing is kept of that call.
  for (const [stops, why] of [
    [[{ path: 'a.go', line: 3, note: 'fine' }, { path: 'nowhere.go', line: 1, note: 'x' }], 'Stop 2 (nowhere.go:1): there is no such file in the repository as it stands. Paths are from the repository\'s root.'],
    [[{ path: 'a.go', line: 400, note: 'x' }], 'Stop 1 (a.go:400): the file has no such lines. Paths are from the repository\'s root.'],
    [[{ path: 'a.go', end_line: 4, note: 'x' }], 'Stop 1 (a.go): endLine needs a line, and comes after it.'],
    [[{ path: '../outside', note: 'x' }], 'Stop 1 (../outside): there is no such file in the repository as it stands. Paths are from the repository\'s root.'],
  ] as const) {
    const refused = await add({ title: 'Refused', summary: 'x', stops });
    assert.deepEqual([refused.isError, textOf(refused)], [true, why]);
  }
  assert.equal((await kept()).length, 2);
  // So is a summary with a diagram that cannot be drawn, named by its place among the summary's diagrams.
  const drawable = '```mermaid\ngraph LR\n  A --> B\n```';
  const broken = await add({ title: 'Refused', summary: `${drawable}\n\n\`\`\`mermaid\ngraph TD\n  A-->\n\`\`\``, stops: [{ path: 'a.go', line: 3, note: 'x' }] });
  assert.deepEqual([broken.isError, textOf(broken)], [true, "Diagram 2 of the summary could not be drawn: Parse error on line 2:\n  A-->\n------^\nExpecting 'NODE_STRING', got 'EOF'"]);
  assert.equal((await kept()).length, 2);
  assert.equal((await add({ title: 'Drawn', summary: drawable, stops: [{ path: 'a.go', line: 3, note: 'x' }] })).isError, undefined);
  await call(at, '/api/rpc/notes.remove', { changeSetId: change, id: (await kept())[2]!.id });

  // check_diagram says the same before anything is written, of several at once, and needs no review.
  const checked = await client.callTool({ name: 'check_diagram', arguments: { diagrams: ['graph LR\n  A --> B', 'graph TD\n  A-->', drawable, 'nonsense here'] } });
  assert.equal(checked.isError, undefined);
  assert.equal(textOf(checked), [
    '2 of 4 could not be drawn: fix them before add_inquiry, which refuses a summary with a diagram that cannot be drawn.',
    '1. Drawn: a flowchart, 160 by 64 pixels.',
    "2. Not drawn. Parse error on line 2:\n  A-->\n------^\nExpecting 'NODE_STRING', got 'EOF'",
    '3. Drawn: a flowchart, 160 by 64 pixels.',
    '4. Not drawn. No diagram type detected for the given text.',
  ].join('\n'));
  assert.deepEqual((checked.structuredContent as { diagrams: unknown[] }).diagrams[0], { drawn: true, kind: 'flowchart', width: 160, height: 64 });
  assert.equal((await client.listTools()).tools.find((t) => t.name === 'check_diagram')!.annotations?.readOnlyHint, true);
  // It opens with its summary, in a panel of its own: one without is refused.
  const bare = await add({ title: 'Bare', stops: [{ path: 'a.go', note: 'x' }] });
  assert.deepEqual([bare.isError, /summary/.test(textOf(bare))], [true, true]);
  assert.match(String((tool.inputSchema.properties as Record<string, { description?: string }>)['summary']?.description), /^The answer to the question, in Markdown/);
  assert.deepEqual((tool.inputSchema as { required?: string[] }).required?.includes('summary'), true);
  const none = await client.callTool({ name: 'add_inquiry', arguments: { review_id: 'never-opened', title: 'x', summary: 'x', stops: [{ path: 'a.go', note: 'x' }] } });
  assert.deepEqual([none.isError, textOf(none)], [true, GONE]);

  // The reviewer's own note, through the page: on the agent's line of inquiry, under their own name. Git knows none here, so it is "The reviewer".
  const added = (await call(at, '/api/rpc/notes.add', { changeSetId: change, inquiry: said.inquiry_id, stop: { path: 'a.go', line: 5, body: 'Mine.' } })).json as { author: string; stops: Array<{ body: string; author?: string }> };
  assert.deepEqual([added.author, added.stops.map((s) => [s.body, s.author])], ['An agent', [['It starts at `One`.', undefined], ['Mine.', 'The reviewer']]]);
  await call(at, '/api/rpc/notes.remove', { changeSetId: change, id: said.inquiry_id, stop: (await kept())[0]!.stops[1]!.id });

  // The code moves on: a note about lines that no longer read the same says so.
  writeFileSync(join(repo.dir, 'a.go'), 'package app\n\nfunc One() int { return 2 }\n\nfunc Two() int { return One() + One() }\n');
  const moved = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  assert.deepEqual(((await call(at, '/api/rpc/notes.get', { changeSetId: moved })).json as { inquiries: Array<{ stops: Array<{ stale?: boolean }> }> }).inquiries.map((x) => x.stops.map((s) => s.stale ?? false)), [[true], [false]]);
});

test('remove_inquiry takes lines of inquiry out by id, and order_inquiries sets the order the outline lists them in', async () => {
  const w = await world('', false);
  const repo = repository();
  const client = await host(w, repo.dir);
  const { opened } = await open(client, { base: 'base' });
  const at = pageAt(opened.link);
  const change = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  const titles = async () => ((await call(at, '/api/rpc/notes.get', { changeSetId: change })).json as { inquiries: Array<{ title: string }> }).inquiries.map((q) => q.title);
  const ids: string[] = [];
  for (const title of ['First', 'Second', 'Third']) {
    const r = await client.callTool({ name: 'add_inquiry', arguments: { review_id: opened.review_id, title, summary: 'x', stops: [{ path: 'a.go', line: 3, note: 'x' }] } });
    ids.push((r.structuredContent as { inquiry_id: string }).inquiry_id);
  }
  const tool = (name: string, inquiry_ids: string[]) => client.callTool({ name, arguments: { review_id: opened.review_id, inquiry_ids } });

  // describe_review gives each one's id, in the outline's order.
  const described = await client.callTool({ name: 'describe_review', arguments: { review_id: opened.review_id } });
  assert.deepEqual((described.structuredContent as { inquiries: Array<{ id: string }> }).inquiries.map((q) => q.id), ids);
  assert.match(textOf(described), new RegExp(`"First" by An agent \\(id ${ids[0]}\\)`));

  // Ordered: those named first, as named; the rest after, as they were.
  const ordered = await tool('order_inquiries', [ids[2]!]);
  assert.ok(!ordered.isError, textOf(ordered));
  assert.deepEqual(await titles(), ['Third', 'First', 'Second']);
  assert.deepEqual((ordered.structuredContent as { inquiries: unknown[] }).inquiries, [{ id: ids[2], title: 'Third' }, { id: ids[0], title: 'First' }, { id: ids[1], title: 'Second' }]);
  assert.match(textOf(ordered), /in this order: 1\. "Third" .*; 2\. "First" .*; 3\. "Second"/);
  // Written again, one keeps its place.
  await client.callTool({ name: 'add_inquiry', arguments: { review_id: opened.review_id, title: 'First', summary: 'y', stops: [{ path: 'a.go', line: 3, note: 'y' }] } });
  assert.deepEqual(await titles(), ['Third', 'First', 'Second']);
  // An id named twice, or one the review does not have, moves nothing.
  const twice = await tool('order_inquiries', [ids[0]!, ids[0]!]);
  assert.deepEqual([twice.isError, textOf(twice)], [true, `Named more than once: ${ids[0]}. Name each line of inquiry once.`]);
  const unknown = await tool('order_inquiries', ['nope']);
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /^No line of inquiry has the id nope\. The review has .*"Third".* Nothing was changed\.$/);
  assert.deepEqual(await titles(), ['Third', 'First', 'Second']);

  // Removed: by id, several at once. An unknown id among them removes nothing.
  assert.equal((await tool('remove_inquiry', [ids[1]!, 'nope'])).isError, true);
  assert.deepEqual(await titles(), ['Third', 'First', 'Second']);
  const removed = await tool('remove_inquiry', [ids[1]!, ids[2]!]);
  assert.ok(!removed.isError, textOf(removed));
  assert.deepEqual(await titles(), ['First']);
  assert.match(textOf(removed), /^Took 2 lines of inquiry out of the review of "feature"\. It has one line of inquiry now, in this order: 1\. "First"/);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(['remove_inquiry', 'order_inquiries'].map((n) => tools.find((t) => t.name === n)!.annotations?.destructiveHint), [true, false]);
  const gone = await client.callTool({ name: 'remove_inquiry', arguments: { review_id: 'never-opened', inquiry_ids: ['x'] } });
  assert.deepEqual([gone.isError, textOf(gone)], [true, GONE]);
});

/** A review with a line of inquiry of two stops in it, written by an agent: what follow-ups are asked under. */
async function inquired(w: World) {
  const repo = repository();
  const client = await host(w, repo.dir);
  const { opened } = await open(client, { base: 'base', title: 'Count twice' });
  const at = pageAt(opened.link);
  const change = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  const added = await client.callTool({ name: 'add_inquiry', arguments: { review_id: opened.review_id, title: 'How Two counts', summary: 'It calls `One` twice.', stops: [
    { path: 'a.go', line: 5, note: '`Two` adds `One` to itself.' },
    { path: 'go.mod', note: 'The module.' },
  ] } });
  const inquiry = (added.structuredContent as { inquiry_id: string }).inquiry_id;
  const stops = ((await call(at, '/api/rpc/notes.get', { changeSetId: change })).json as { inquiries: Array<{ stops: Array<{ id: string }> }> }).inquiries[0]!.stops.map((s) => s.id);
  const threads = async () => ((await call(at, '/api/rpc/threads.get', { changeSetId: change })).json as { threads: Thread[] }).threads;
  /** Writes a follow-up as the reviewer does, and gives its id. */
  const followup = async (on: { inquiry: string; stop?: string }, body: string) => ((await call(at, '/api/rpc/threads.write', { changeSetId: change, on, body })).json as unknown as Thread).followups.at(-1)!.id;
  /** Asks what is written, as the page's Ask does; or with ids those, asked again. */
  const ask = async (ids?: string[]) => (await call(at, '/api/ask', { changeSetId: change, ...(ids ? { ids } : {}) })).json;
  const followupOf = async (id: string) => (await threads()).flatMap((t) => t.followups).find((f) => f.id === id)!;
  return { repo, client, opened, at, change, inquiry, stops, threads, followup, ask, followupOf };
}
const AFTER = 'Reply to each follow-up with reply_to_followups, in one call: the user sees each reply under the note. Answer what is asked; change code only when a follow-up asks for a change, and then say in the reply what you changed. Then call wait_for_review again: more follow-ups, and the review\'s answer, come that way.';

test('follow-ups the user asks under notes reach the agent through wait_for_review, and reply_to_followups puts its replies under them', async () => {
  const w = await world('', false);
  const { client, opened, at, inquiry, stops, followup, ask, followupOf } = await inquired(w);
  const reply = (replies: Array<{ followup_id: string; reply: string }>) => client.callTool({ name: 'reply_to_followups', arguments: { review_id: opened.review_id, replies } });

  const tools = (await client.listTools()).tools;
  const replies = tools.find((t) => t.name === 'reply_to_followups')!;
  assert.match(replies.description ?? '', /^Replies to follow-ups that wait_for_review gave: .* Then call wait_for_review again\. On a host that runs tools as tasks, with nothing more to reply to, the call is that wait: .* Do not call wait_for_review besides\.$/s);
  assert.deepEqual(replies.annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
  assert.match(tools.find((t) => t.name === 'wait_for_review')!.description ?? '', /It also returns follow-ups: .* \(decision "asked"\)\. Reply to each with reply_to_followups, then call this again\.$/);
  assert.match(client.getInstructions() ?? '', /\nThe user may write follow-ups under notes and summaries, and ask them\. .* Reply to each with reply_to_followups, then call wait_for_review again\..* On a host that runs tools as tasks, add_inquiry and reply_to_followups come back as a wait of their own, which ends with what the user does next: do not call wait_for_review after them\.\n/);

  // A follow-up is a draft until the reviewer asks it: nothing reaches the agent.
  const first = await followup({ inquiry, stop: stops[0] }, 'Why not multiply?');
  assert.equal((await wait(client, opened.review_id, 0)).answered.decision, 'none');
  // Asked while nobody waits, it is kept, and the next wait has it at once: the note, its code, and what is asked.
  assert.deepEqual(await ask(), { asked: 1, delivered: false });
  const { result, answered } = await wait(client, opened.review_id, 0);
  assert.equal(answered.decision, 'asked');
  assert.deepEqual(answered.followups, [{
    followup_id: first, asks: 'Why not multiply?', author: 'The reviewer', inquiry: 'How Two counts', path: 'a.go', line: 5,
    note: '`Two` adds `One` to itself.', note_author: 'An agent', code: 'func Two() int { return One() + One() }', earlier: [],
  }]);
  assert.deepEqual([answered.comments, answered.link, answered.next], [[], opened.link, AFTER]);
  assert.equal(answered.message, [
    'A follow-up the user asked in the review:',
    `### Follow-up ${first}: on the note on a.go:5, in "How Two counts"`,
    'The note (by An agent):', '> `Two` adds `One` to itself.',
    'The code it is about:', '```\nfunc Two() int { return One() + One() }\n```',
    'The reviewer asks:', '> Why not multiply?',
    AFTER,
  ].join('\n\n'));
  assert.equal(textOf(result), answered.message);
  // The agent has it: it waits for the reply, and stays as it was asked. (It is marked taken once the
  // agent's side has said it has it, as comments are marked sent: a moment after the call returns.)
  assert.ok(await until(async () => (await followupOf(first)).state === 'taken'));
  assert.equal((await followupOf(first)).takenBy, 'An agent');
  assert.equal((await wait(client, opened.review_id, 0)).answered.decision, 'none', 'given once');
  const reworded = await call(at, '/api/rpc/threads.write', { changeSetId: (await call(at, '/api/open', { scope: 'all' })).json.id, id: first, body: 'Changed my mind.' });
  assert.deepEqual([reworded.status, reworded.json.error], [500, 'An agent has this follow-up already, so it stays as it was asked. Write another once it has replied.']);

  // The reply, in Markdown, goes under it.
  const replied = await reply([{ followup_id: first, reply: 'Adding reads as **twice**.' }]);
  assert.ok(!replied.isError, textOf(replied));
  const next = 'Call wait_for_review again: more follow-ups, and the review\'s answer, come that way.';
  assert.deepEqual(replied.structuredContent, { replied: 1, followups: [], link: opened.link, next, message: `Your reply is under its follow-up in the review of "Count twice": pages open on it show it within seconds.\n\n${next}` });
  assert.deepEqual([(await followupOf(first)).state, (await followupOf(first)).reply?.body, (await followupOf(first)).reply?.author], ['answered', 'Adding reads as **twice**.', 'An agent']);
  // Replied to already, never asked, or not there: the whole call is refused, by id, and nothing is written.
  const twice = await reply([{ followup_id: first, reply: 'Again.' }]);
  assert.deepEqual([twice.isError, textOf(twice)], [true, `${first} has a reply already. No follow-up waits for a reply. Nothing was written.`]);
  const draft = await followup({ inquiry, stop: stops[1] }, 'Which Go?');
  const wrong = await reply([{ followup_id: draft, reply: 'x' }, { followup_id: 'nope', reply: 'x' }]);
  assert.deepEqual([wrong.isError, textOf(wrong)], [true, `${draft} has not been asked yet; nope is not a follow-up of this review (the user may have taken it away). No follow-up waits for a reply. Nothing was written.`]);
  await call(at, '/api/rpc/threads.remove', { changeSetId: (await call(at, '/api/open', { scope: 'all' })).json.id, id: draft });

  // While the agent waits, a follow-up asked is its answer at once, with what was said under the note before.
  const waiting = wait(client, opened.review_id, 30);
  assert.ok(await until(async () => (await state(at)).waiting === true));
  const second = await followup({ inquiry, stop: stops[0] }, 'And for three?');
  assert.deepEqual(await ask(), { asked: 1, delivered: true });
  const got = (await waiting).answered;
  assert.deepEqual([got.decision, got.followups?.map((f) => [f.followup_id, f.asks, f.earlier])], ['asked', [[second, 'And for three?', [{ asked: 'Why not multiply?', reply: 'Adding reads as **twice**.' }]]]]);
  assert.match(got.message, /\n\nAsked before:\n\n> Why not multiply\?\n\nReplied:\n\n> Adding reads as \*\*twice\*\*\.\n\nThe reviewer asks:\n\n> And for three\?\n\n/);

  // Asked while the agent works, follow-ups come with its next reply's result, and are its own from then on.
  const third = await followup({ inquiry }, 'Is `One` ever not 1?');
  assert.deepEqual(await ask(), { asked: 1, delivered: false });
  const meanwhile = await reply([{ followup_id: second, reply: 'Then `One() * 3`.' }]);
  const said = meanwhile.structuredContent as { replied: number; followups: Followup[]; next: string; message: string };
  assert.deepEqual(said.followups, [{ followup_id: third, asks: 'Is `One` ever not 1?', author: 'The reviewer', inquiry: 'How Two counts', note_author: 'An agent', summary: 'It calls `One` twice.', earlier: [] }]);
  assert.equal(said.next, AFTER);
  assert.match(said.message, /^Your reply is under its follow-up .*\n\nThe user asked a follow-up meanwhile, yours now:\n\n### Follow-up \w+: on its summary, in "How Two counts"\n\nThe summary \(by An agent\):\n\n> It calls `One` twice\.\n\n/);
  assert.equal((await followupOf(third)).state, 'taken');

  // One an agent took and never answered can be asked again: the next wait has it again.
  assert.deepEqual(await ask([third]), { asked: 1, delivered: false });
  assert.deepEqual((await wait(client, opened.review_id, 0)).answered.followups?.map((f) => f.followup_id), [third]);
  // A reply with a diagram that cannot be drawn is refused, and nothing is written.
  const broken = await reply([{ followup_id: third, reply: '```mermaid\ngraph TD\n  A-->\n```' }]);
  assert.equal(broken.isError, true);
  assert.match(textOf(broken), /^Diagram 1 of the reply to \w+ could not be drawn: Parse error on line 2:[\s\S]*\n\nNothing was written\.$/);
  assert.ok(await until(async () => (await followupOf(third)).state === 'taken'));
  assert.equal((await reply([{ followup_id: third, reply: 'Never.' }])).isError, undefined);

  // Follow-ups go with the review's answer: comments sent while one was asked come with it.
  const fourth = await followup({ inquiry, stop: stops[1] }, 'Which Go version?');
  await ask();
  const id = await write(at, 'Why two calls?');
  assert.deepEqual((await call(at, '/api/send', { changeSetId: id })).json, { sent: 1, delivered: false, closed: false });
  const both = (await wait(client, opened.review_id, 0)).answered;
  assert.deepEqual([both.decision, both.comments.length, both.followups?.map((f) => [f.followup_id, f.path, f.line, f.note])], ['commented', 1, [[fourth, 'go.mod', undefined, 'The module.']]]);
  assert.match(both.message, /^Review comments on the working tree .*\n\nA follow-up the user asked in the review:\n\n### Follow-up \w+: on the note on go\.mod, in "How Two counts"\n\n/s);

  // A review that is not open, and a call without what it needs, are said as the tool's result.
  const gone = await client.callTool({ name: 'reply_to_followups', arguments: { review_id: 'never-opened', replies: [{ followup_id: fourth, reply: 'x' }] } });
  assert.deepEqual([gone.isError, textOf(gone)], [true, GONE]);
  const empty = await client.callTool({ name: 'reply_to_followups', arguments: { review_id: opened.review_id, replies: [] } });
  assert.equal(empty.isError, true);
});

test('a command that waits on the review is never given follow-ups: they wait for an agent', async () => {
  const w = await world('', false);
  const { client, opened, at, repo, inquiry, stops, followup, ask, followupOf } = await inquired(w);
  const first = await followup({ inquiry, stop: stops[0] }, 'Why not multiply?');
  // raven review, on the same checkout: the same page, and a command waits on it.
  const command = review(w, repo);
  await command.link;
  assert.deepEqual(await state(at), { waiting: true, who: 'A command', followups: true });
  assert.deepEqual(await ask(), { asked: 1, delivered: false });
  assert.equal((await followupOf(first)).state, 'asked');
  // The command waits on for the review's answer, and has it.
  assert.equal((await call(at, '/api/approve', { changeSetId: (await call(at, '/api/open', { scope: 'all' })).json.id })).json.delivered, true);
  const done = await command.done;
  assert.equal(done.code, 0, done.err);
  assert.doesNotMatch(`${done.out}${done.err}`, /multiply/);
  // The agent has the follow-up when it next waits.
  const { answered } = await wait(client, opened.review_id, 0);
  assert.deepEqual([answered.decision, answered.followups?.map((f) => f.followup_id)], ['asked', [first]]);
});

test('to a host that takes tasks, add_inquiry and reply_to_followups are the wait: each a task, ended by the next follow-up', async () => {
  const w = await world('', false);
  const repo = repository();
  const { client, raw } = await taskHost(w, repo.dir);
  const { opened } = await open(client, { base: 'base' });
  const at = pageAt(opened.link);
  const change = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  const ended = async (taskId: string) => {
    let done: Record<string, unknown> = {};
    assert.ok(await until(async () => (done = (await raw('tasks/get', { taskId })).result!).status === 'completed'));
    return (done.result as { structuredContent: Answered & Record<string, unknown> }).structuredContent;
  };
  const ask = async (on: Record<string, string>, body: string) => {
    const id = ((await call(at, '/api/rpc/threads.write', { changeSetId: change, on, body })).json as unknown as Thread).followups.at(-1)!.id;
    return { id, asking: call(at, '/api/ask', { changeSetId: change }) };
  };

  // The line of inquiry is written, and the call comes back as a task: the wait, which no agent has to remember to start.
  const added = (await raw('tools/call', { name: 'add_inquiry', arguments: { review_id: opened.review_id, title: 'How Two counts', summary: 'Twice.', stops: [{ path: 'a.go', line: 5, note: 'Here.' }] } })).result!;
  assert.equal(added.resultType, 'task');
  const inquiry = (await call(at, '/api/rpc/notes.get', { changeSetId: change })).json.inquiries as Array<{ id: string; stops: Array<{ id: string }> }>;
  // A wait asked for besides starts no second one: two would each be given the same follow-ups.
  const besides = (await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id } })).result!;
  assert.deepEqual([besides.resultType, (besides.structuredContent as Answered).decision], ['complete', 'none']);
  assert.match((besides.structuredContent as Answered).message, /^A wait of yours runs on this review already, as a task/);
  // So is a second line of inquiry: told the wait runs.
  const another = (await raw('tools/call', { name: 'add_inquiry', arguments: { review_id: opened.review_id, title: 'Where One is', summary: 'Here.', stops: [{ path: 'a.go', line: 3, note: 'One.' }] } })).result!;
  assert.match((another.structuredContent as { message: string }).message, /Tell the user it is there to walk, .* A wait of yours runs on this review already/);

  const first = await ask({ inquiry: inquiry[0]!.id }, 'Why twice?');
  const result = await ended(String(added.taskId));
  assert.deepEqual([result.decision, result.inquiry_id, result.followups?.map((f) => [f.followup_id, f.asks])], ['asked', inquiry[0]!.id, [[first.id, 'Why twice?']]]);
  assert.match(result.message, /^"How Two counts" is in the review of "feature" as a line of inquiry with 1 stop\.\n\nWhat the user did after that:\n\nA follow-up the user asked/);
  assert.match(result.next!, /On this host that call then waits, as a task, for what the user does next.* Do not call wait_for_review besides\.$/);
  assert.deepEqual((await first.asking).json, { asked: 1, delivered: true });

  // The reply is the next wait, ended by the next follow-up.
  const replied = (await raw('tools/call', { name: 'reply_to_followups', arguments: { review_id: opened.review_id, replies: [{ followup_id: first.id, reply: 'Because `Two`.' }] } })).result!;
  assert.equal(replied.resultType, 'task');
  const second = await ask({ inquiry: inquiry[0]!.id, stop: inquiry[0]!.stops[0]!.id }, 'And here?');
  const again = await ended(String(replied.taskId));
  assert.deepEqual([again.decision, again.replied, again.followups?.map((f) => f.followup_id)], ['asked', 1, [second.id]]);
  assert.match(again.message, /^Your reply is under its follow-up in the review of "feature".*\n\nWhat the user did after that:\n\nA follow-up/s);
  assert.deepEqual((await second.asking).json, { asked: 1, delivered: true });
});

test('focus_review folds mechanical lines away, each checked, and configure_review sets the view every page shows', async () => {
  const w = await world('', false);
  const repo = repository();
  // Uncommitted work too: One returns 20 now. The change adds lines 3 to 5 and removes the old line 3.
  // (A file of another size: git takes one of the same size, written in the same second, as unchanged.)
  writeFileSync(join(repo.dir, 'a.go'), 'package app\n\nfunc One() int { return 20 }\n\nfunc Two() int { return One() + One() }\n');
  const client = await host(w, repo.dir);
  const { opened } = await open(client, { base: 'base' });
  const at = pageAt(opened.link);
  const change = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  const focus = async () => (await call(at, '/api/rpc/focus.get', { changeSetId: change })).json as { folds: Array<{ path: string; side: string; line: number; endLine?: number; why: string; quote: string }>; author?: string; view: { shown: string; by: string } };
  const fold = (folds: unknown[]) => client.callTool({ name: 'focus_review', arguments: { review_id: opened.review_id, folds } });

  // What a fold can take: describe_review lists each file's added and removed lines.
  const described = (await client.callTool({ name: 'describe_review', arguments: { review_id: opened.review_id } })).structuredContent as { files: Array<{ added: unknown; removed: unknown }>; focus: unknown };
  assert.deepEqual([described.files[0]!.added, described.files[0]!.removed, described.focus], [[[3, 5]], [[3, 3]], { folds: 0, view: 'focus', by: 'settings' }]);

  // Two folds: the blank line, and the old line with the one that took its place, said the same way.
  const done = await fold([{ path: 'a.go', line: 4, why: 'a blank line' }, { path: 'a.go', side: 'old', line: 3, why: 'the value `One` returns' }, { path: 'a.go', line: 3, why: 'the value `One` returns' }]);
  assert.ok(!done.isError, textOf(done));
  assert.deepEqual(done.structuredContent, { folds: 3, lines: 3, link: opened.link, message: '3 runs of changed lines (3 lines) are folded in the review of "feature". In the Focus view each shows as one row saying why, which the user can open; they are not counted as read. This replaces any folded before.' });
  const kept = await focus();
  assert.deepEqual([kept.author, kept.folds.map((f) => [f.side, f.line, f.why, f.quote])], ['An agent', [['new', 4, 'a blank line', ''], ['old', 3, 'the value `One` returns', 'func One() int { return 1 }'], ['new', 3, 'the value `One` returns', 'func One() int { return 20 }']]]);

  // Each fold is checked, and the first that is wrong is refused by name; nothing of that call is kept.
  await client.callTool({ name: 'add_inquiry', arguments: { review_id: opened.review_id, title: 'Why Two', summary: 'Doubling.', stops: [{ path: 'a.go', line: 5, note: 'It doubles `One`.' }] } });
  for (const [folds, why] of [
    [[{ path: 'a.go', line: 1, why: 'x' }], 'Fold 1 (a.go new 1): line 1 is not a line the change adds. A fold takes changed lines only: describe_review lists them.'],
    [[{ path: 'a.go', line: 5, why: 'x' }], 'Fold 1 (a.go new 5): there is a note on line 5. A place with a note is something to read: it is not folded.'],
    [[{ path: 'b.go', line: 1, why: 'x' }], 'Fold 1 (b.go new 1): the review shows no such file. Folds are for files of the change, by their paths from the repository\'s root.'],
    [[{ path: 'a.go', line: 3, end_line: 4, why: 'x' }, { path: 'a.go', line: 4, why: 'y' }], 'Fold 2 (a.go new 4): line 4 is on another fold already.'],
  ] as const) {
    const refused = await fold([...folds]);
    assert.deepEqual([refused.isError, textOf(refused)], [true, why]);
  }
  // Every changed line of a file is never folded: a whole file is left out by a rule, which is the reviewer's.
  await client.callTool({ name: 'add_inquiry', arguments: { review_id: opened.review_id, title: 'Why Two', summary: 'Doubling.', stops: [{ path: 'go.mod', note: 'Elsewhere.' }] } });
  const all = await fold([{ path: 'a.go', line: 3, end_line: 5, why: 'x' }, { path: 'a.go', side: 'old', line: 3, why: 'x' }]);
  assert.deepEqual([all.isError, textOf(all)], [true, 'Folds on a.go take every line it changes. A whole file is left out by a rule the reviewer sets, not by a fold: leave its telling lines unfolded.']);
  assert.equal((await focus()).folds.length, 3);

  // The view: the user's settings, until an agent asks for another, on every page.
  assert.deepEqual((await focus()).view, { shown: 'focus', by: 'settings' });
  const set = await client.callTool({ name: 'configure_review', arguments: { review_id: opened.review_id, view: 'file' } });
  assert.match(textOf(set), /^The review of "feature" now shows the file view, on every page open on it\./);
  assert.deepEqual([(await focus()).view.shown, (await focus()).view.by], ['file', 'agent']);
  const wrong = await client.callTool({ name: 'configure_review', arguments: { review_id: opened.review_id, view: 'split' } });
  assert.equal(wrong.isError, true);

  // An empty list unfolds everything.
  assert.equal(textOf(await fold([])), 'Nothing is folded in the review of "feature" now.');
  assert.deepEqual([(await focus()).folds, (await focus()).author], [[], undefined]);
});

test('raven mcp --no-tasks has every host wait in the call, and says nothing of tasks', async () => {
  const w = await world('', false);
  const repo = repository();
  const { client, raw } = await taskHost(w, repo.dir, '--no-tasks');
  assert.deepEqual(Object.keys(client.getServerCapabilities()?.extensions ?? {}), ['io.modelcontextprotocol/skills']);
  const { tools } = await client.listTools();
  assert.doesNotMatch(`${client.getInstructions()} ${JSON.stringify(tools)}`, /task/i, 'an agent is told of no task it will never see');
  assert.ok(new RegExp(`or approval with no comments\\. It waits up to timeout_seconds \\(default ${DEFAULT_WAIT_SECONDS}\\)\\.`).test(tools[1]!.description ?? ''), tools[1]!.description);
  const { opened } = await open(client, { base: 'base' });
  // A host that says it takes tasks is answered with a call that waits all the same.
  const plain = (await raw('tools/call', { name: 'wait_for_review', arguments: { review_id: opened.review_id, timeout_seconds: 0 } })).result!;
  assert.deepEqual([plain.resultType, (plain.structuredContent as Answered).decision, plain.taskId], ['complete', 'none', undefined]);
  // And there is no task to ask about: the server does not know the question.
  assert.equal((await raw('tasks/get', { taskId: `${opened.review_id}.abcdefgh` })).error?.code, -32601);
});

test('raven mcp refuses a wait that is not a number of minutes', async () => {
  const w = await world('', false);
  const refused = raven(w, 'mcp', '--wait', 'soon');
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '', 'nothing on the channel a host reads');
  assert.match(refused.stderr, /^raven: --wait takes a number of minutes: how long a tool waits for a review's answer when a call does not say\.\n$/);
});
