/// <reference lib="dom" />
// Follow-ups under notes, and an agent's replies (decision 0026), in a real browser on the page the
// background process serves, with an agent of its own: raven's MCP server in this process, and a
// client of the same SDK standing in for the agent's host. The reviewer writes follow-ups and asks
// them; the agent has them through wait_for_review and replies with reply_to_followups; the page
// shows the replies under the follow-ups. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import { createServer } from '../src/mcp.ts';
import { call, repository, scratch, stopWorlds, world, type World } from './world.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const TITLE = 'Count twice';

let browser: Browser | undefined;
const clients: Client[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  stopWorlds();
});

/** An agent's host, joined to raven's MCP server in this process. */
async function agentIn(w: World, cwd: string) {
  const client = new Client({ name: 'raven-test-host', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await (await createServer({ env: w.env, cwd })).connect(serverSide);
  await client.connect(clientSide);
  clients.push(client);
  const tool = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args }, { timeout: 60_000 });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result.structuredContent as Record<string, unknown>;
  };
  return { client, tool };
}

const said = (page: Page, text: string | RegExp) => page.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();
const NOTE = 'the note "How Two counts, 2 of 2: line 5"';

/** The review of a small change with a line of inquiry an agent wrote, open in the browser. */
async function reviewed() {
  const w = await world('', false);
  const repo = repository();
  const agent = await agentIn(w, repo.dir);
  const opened = await agent.tool('open_review', { base: 'base', title: TITLE });
  const id = String(opened.review_id);
  await agent.tool('add_inquiry', {
    review_id: id, title: 'How Two counts', summary: 'It calls `One` **twice**.', numbered: true,
    stops: [{ path: 'a.go', line: 3, note: '`One` gives 1.' }, { path: 'a.go', line: 5, note: '`Two` adds `One` to itself.' }],
  });
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(String(opened.link));
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  const m = /^http:\/\/127\.0\.0\.1:(\d+)(\/r\/[\w-]+)\/\?t=([\w-]+)$/.exec(String(opened.link))!;
  const at = { port: Number(m[1]), base: m[2]!, token: m[3]! };
  return { w, repo, agent, id, page, at };
}

/** The follow-ups under a note or a panel, as the page shows them: who, how each stands, what it says, and its reply. */
const followups = (where: Locator) =>
  where.locator('[data-followup]').evaluateAll((els) =>
    els.map((el) => [
      el.getAttribute('data-state'),
      el.querySelector('[data-followup-state]')?.textContent ?? null,
      el.querySelector('[data-prose]')?.textContent ?? '',
      el.querySelector('[data-reply]')?.textContent ?? null,
    ]),
  );

test('the reviewer writes follow-ups under a note, asks them all at once, and reads the agent\'s replies under them', { skip }, async () => {
  const { agent, id, page } = await reviewed();
  const note = page.locator('[data-note]').filter({ hasText: 'Two adds One to itself.' });
  await note.waitFor();

  // A follow-up is written under the note, and kept as a draft: the bar under the header says what asking does.
  await note.getByRole('button', { name: `Follow up on ${NOTE}` }).click();
  const form = page.getByRole('form', { name: `Follow up on ${NOTE}` });
  await form.getByRole('textbox').fill('Why not multiply?');
  await form.getByRole('button', { name: `Add a follow-up on ${NOTE}` }).click();
  await note.locator('[data-followup][data-state="draft"]').waitFor();
  assert.deepEqual(await followups(note), [['draft', 'Not asked yet: Ask, under the header, asks it with any others.', 'Why not multiply?', null]]);
  const bar = page.getByRole('group', { name: 'Your follow-ups' });
  await bar.getByText('You have 1 follow-up to ask. No agent is waiting for this review now: it goes to the next that asks.').waitFor();
  // One at a time under a note: the next is written once this one has its reply.
  assert.equal(await note.getByRole('button', { name: `Follow up on ${NOTE}` }).count(), 0);

  // Until an agent has it, the reviewer can change it.
  await note.getByRole('button', { name: 'Change this follow-up' }).click();
  const changing = page.getByRole('form', { name: `Change your follow-up on ${NOTE}` });
  await changing.getByRole('textbox').fill('Why not multiply by two?');
  await changing.getByRole('button', { name: 'Keep this follow-up' }).click();
  await note.locator('[data-followup] [data-prose]').getByText('Why not multiply by two?').waitFor();

  // An agent waits: asked, the follow-up is its answer at once, and the page says it has it.
  const waiting = agent.tool('wait_for_review', { review_id: id, timeout_seconds: 30 });
  await bar.getByText('You have 1 follow-up to ask. An agent is waiting, and has it at once.').waitFor();
  await bar.getByRole('button', { name: 'Ask 1 follow-up' }).click();
  await said(page, 'Asked 1 follow-up: an agent has it.');
  const answer = await waiting;
  assert.equal(answer.decision, 'asked');
  const [asked] = answer.followups as Array<{ followup_id: string; asks: string; note: string }>;
  assert.deepEqual([asked!.asks, asked!.note], ['Why not multiply by two?', '`Two` adds `One` to itself.']);
  await note.locator('[data-followup][data-state="taken"]').waitFor();
  assert.deepEqual(await followups(note), [['taken', 'An agent has it.', 'Why not multiply by two?', null]]);
  assert.equal(await note.getByRole('button', { name: 'Change this follow-up' }).count(), 0, 'it stays as it was asked');
  assert.equal(await bar.count(), 0, 'nothing is left to ask');

  // The reply, in Markdown, arrives under it, and the page says so.
  await agent.tool('reply_to_followups', { review_id: id, replies: [{ followup_id: asked!.followup_id, reply: 'Adding reads as **twice**:\n\n```go\nreturn One() + One()\n```' }] });
  await said(page, 'An agent replied to your follow-up on a note of "How Two counts".');
  const reply = note.locator('[data-reply]');
  await reply.waitFor();
  assert.equal(await reply.locator('strong').innerText(), 'twice');
  assert.match(await reply.locator('pre').innerText(), /return One\(\) \+ One\(\)/);
  assert.deepEqual((await followups(note)).map(([state, words]) => [state, words]), [['answered', null]]);
  // And the thread goes on.
  await note.getByRole('button', { name: `Follow up on ${NOTE}` }).waitFor();
  assert.equal(await note.getByRole('button', { name: `Follow up on ${NOTE}` }).innerText(), 'Follow up again');
});

test('a follow-up on a line of inquiry\'s summary, one asked again, and a thread whose note has gone', { skip }, async () => {
  const { agent, id, page } = await reviewed();
  await page.locator('[data-inquiry]').first().click();
  const panel = page.locator('[data-opening]');
  await panel.waitFor();
  const about = 'the summary of "How Two counts"';
  await panel.getByRole('button', { name: `Follow up on ${about}` }).click();
  const form = page.getByRole('form', { name: `Follow up on ${about}` });
  // Escape lets it go, and nothing is written.
  await form.getByRole('textbox').fill('Gone in a moment');
  await form.getByRole('textbox').press('Escape');
  await form.waitFor({ state: 'detached' });
  assert.equal(await panel.locator('[data-followup]').count(), 0);
  // Written, and taken away again.
  await panel.getByRole('button', { name: `Follow up on ${about}` }).click();
  await form.getByRole('textbox').fill('Is `One` ever not 1?');
  await form.getByRole('button', { name: `Add a follow-up on ${about}` }).click();
  await panel.locator('[data-followup]').waitFor();
  assert.equal(await panel.locator('[data-followup] code').innerText(), 'One', 'a name in backticks is set as code');
  await panel.getByRole('button', { name: 'Take this follow-up away' }).click();
  await panel.locator('[data-followup]').waitFor({ state: 'detached' });

  // Asked while nobody waits: it waits for an agent. One the agent took and did not reply to can be asked again.
  await panel.getByRole('button', { name: `Follow up on ${about}` }).click();
  await form.getByRole('textbox').fill('Why twice?');
  await form.getByRole('button', { name: `Add a follow-up on ${about}` }).click();
  await page.getByRole('group', { name: 'Your follow-ups' }).getByRole('button', { name: 'Ask 1 follow-up' }).click();
  await said(page, 'Asked 1 follow-up. It goes to an agent when one next asks for this review.');
  await page.getByRole('group', { name: 'Your follow-ups' }).getByText('A follow-up you asked waits for an agent to ask for this review.').waitFor();
  assert.deepEqual(await followups(panel), [['asked', 'Asked. It goes to an agent when one next asks for this review.', 'Why twice?', null]]);
  const first = await agent.tool('wait_for_review', { review_id: id, timeout_seconds: 0 });
  assert.equal(first.decision, 'asked');
  await panel.locator('[data-followup][data-state="taken"]').waitFor();
  await panel.getByRole('button', { name: 'Ask again' }).click();
  await said(page, 'Asked 1 follow-up. It goes to an agent when one next asks for this review.');
  await panel.locator('[data-followup][data-state="asked"]').waitFor();
  const again = await agent.tool('wait_for_review', { review_id: id, timeout_seconds: 0 });
  assert.deepEqual((again.followups as Array<{ asks: string }>).map((f) => f.asks), ['Why twice?']);

  // Under the note on line 5 too (walking shows it in the file, and in a pane of its own: the same thread in both); then
  // the agent writes the line of inquiry anew without that note. The thread stays, with the line of inquiry.
  const note = page.locator('[data-note]').filter({ hasText: 'Two adds One to itself.' }).first();
  await note.getByRole('button', { name: `Follow up on ${NOTE}` }).click();
  await page.getByRole('form', { name: `Follow up on ${NOTE}` }).getByRole('textbox').fill('And for three?');
  await page.getByRole('form', { name: `Follow up on ${NOTE}` }).getByRole('button', { name: `Add a follow-up on ${NOTE}` }).click();
  await note.locator('[data-followup]').waitFor();
  await agent.tool('add_inquiry', { review_id: id, title: 'How Two counts', summary: 'It calls `One` **twice**.', stops: [{ path: 'a.go', line: 3, note: '`One` gives 1.' }] });
  const gone = panel.locator('[data-thread][data-gone]');
  await gone.waitFor({ timeout: 15_000 });
  assert.equal(await gone.locator('div').first().innerText(), 'A note on a.go:5 by An agent, since taken out or written anew. It read:');
  assert.deepEqual(await followups(gone), [['draft', 'Not asked yet: Ask, under the header, asks it with any others.', 'And for three?', null]]);
  await gone.getByText('Two adds One to itself.').waitFor();
});

test('a shared copy carries the threads, and its reader can write none', { skip }, async () => {
  const { agent, id, page, at } = await reviewed();
  const change = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  const stop = ((await call(at, '/api/rpc/notes.get', { changeSetId: change })).json as { inquiries: Array<{ id: string; stops: Array<{ id: string }> }> }).inquiries[0]!;
  await call(at, '/api/rpc/threads.write', { changeSetId: change, on: { inquiry: stop.id, stop: stop.stops[1]!.id }, body: 'Why not multiply?' });
  await call(at, '/api/ask', { changeSetId: change });
  const { followups: [asked] } = (await agent.tool('wait_for_review', { review_id: id, timeout_seconds: 0 })) as { followups: Array<{ followup_id: string }> };
  await agent.tool('reply_to_followups', { review_id: id, replies: [{ followup_id: asked!.followup_id, reply: 'Adding reads as **twice**.' }] });
  const { name, html } = (await call(at, '/api/share', { changeSetId: change })).json as { name: string; html: string };
  const file = join(scratch, name);
  writeFileSync(file, html);
  await page.close();

  const copy = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  copy.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await copy.goto(pathToFileURL(file).href);
  await copy.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  const note = copy.locator('[data-note]').filter({ hasText: 'Two adds One to itself.' });
  await note.locator('[data-reply]').waitFor();
  assert.deepEqual(await followups(note), [['answered', null, 'Why not multiply?', 'An agentAdding reads as twice.']]);
  // Whoever wrote it is named: the reader is somebody else. Nothing to change, take away, ask or write.
  assert.equal(await note.locator('[data-followup]').getByText('The reviewer').count(), 1);
  assert.equal(await note.getByRole('button', { name: /follow-up|Follow up|Ask again/ }).count(), 0);
  assert.equal(await copy.getByRole('group', { name: 'Your follow-ups' }).count(), 0);
});
