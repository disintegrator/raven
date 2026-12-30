// The whole way, with nothing stood in for but the person's hands and the agent's mind: `raven mcp` through
// the official SDK, the background process it starts, and the page at the link it gives, in Chrome.
//   RAVEN_BIN=… bun test ./agent/together.ts
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { chrome, closeBrowser, leave, noChrome, press, row, write } from './frame.ts';
import { clean, type Json, RAVEN, world } from './world.ts';

setDefaultTimeout(90_000);
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  await closeBrowser();
  await clean();
});

test.skipIf(noChrome)('an agent asks for a review, and the reviewer answers in the browser', async () => {
  const w = world();
  const connect = async () => {
    const client = new Client({ name: 'raven-test-host', version: '1.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    clients.push(client);
    await client.connect(new StdioClientTransport({ command: RAVEN, args: ['mcp'], cwd: w.repo, env: w.env }));
    return async (name: string, args: object = {}): Promise<Json> => {
      const r: Json = await client.callTool({ name, arguments: args as Record<string, unknown> }, { timeout: 60_000 });
      if (r.isError) throw new Error(`${name}: ${r.content[0].text}`);
      return r.structuredContent;
    };
  };
  const tool = await connect();
  const { link, review_id } = await tool('open_review');

  const page = await (await chrome()).newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(link);
  const frame = page.frames()[1]!;
  await row(frame, 'return "hello "').waitFor();
  const shot = async (name: string) => { if (process.env.RAVEN_TEST_SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: join(process.env.RAVEN_TEST_SHOTS, `${name}.png`) }); } };

  // It explains first. The page that is open shows it, and a question under it comes back.
  const { inquiry_id } = await tool('add_inquiry', { review_id, title: 'How does Hi greet?', summary: 'It adds a name.', stops: [{ path: 'greet.go', line: 5, end_line: 6, note: 'Set here.' }] });
  expect(inquiry_id).toBeTruthy();
  await frame.getByText('Set here.').first().waitFor();

  const waiting = tool('wait_for_review', { review_id, timeout_seconds: 50 });
  await write(page, frame, 'return "hello "', 'Why a variable?');
  await page.keyboard.press('s');
  await press(page, frame, 'Prepare comments');
  await frame.locator('pre', { hasText: 'Why a variable?' }).first().waitFor();
  await shot('mcp-prepared');
  await press(page, frame, /^Send$/);
  const answer = await waiting;
  expect(answer).toMatchObject({ decision: 'commented', comments: [{ path: 'greet.go', line: 6, body: 'Why a variable?' }] });
  await frame.waitForFunction(() => { const all = [...document.querySelectorAll('.card.comment')]; return all.length > 0 && all.every((c) => !c.textContent!.includes('Not sent')); });
  await shot('mcp-taken');

  // A question, taken while the agent works on something else, and answered under its line.
  await leave(page, frame);
  await write(page, frame, 'name := "you"', 'Who is you?', 'a');
  await page.keyboard.press('s');
  await press(page, frame, 'Prepare questions');
  await press(page, frame, /^Send$/);
  const asked = await tool('wait_for_review', { review_id });
  expect(asked).toMatchObject({ decision: 'asked', followups: [{ asks: 'Who is you?', path: 'greet.go', line: 5 }] });
  await leave(page, frame);
  await tool('reply_to_followups', { review_id, replies: [{ followup_id: asked.followups[0].followup_id, reply: 'Nobody in **particular**.' }] });
  await frame.locator('.card.question strong', { hasText: 'particular' }).first().waitFor();

  // The agent changes the code. The page says so, and what is approved is what is there.
  w.write('greet.go', (await Bun.file(join(w.repo, 'greet.go')).text()).replace('\tname := "you"\n\treturn "hello " + name', '\treturn "hello you"'));
  await frame.waitForFunction(() => document.querySelector('.row') !== null);
  await Bun.sleep(3000);
  await page.keyboard.press('r');
  await row(frame, 'return "hello you"').waitFor();
  await page.keyboard.press('s');
  await press(page, frame, 'Prepare approval');
  await press(page, frame, /^Send$/);
  // Given while nobody waits, also to a process that wasn't there.
  const again = await connect();
  expect(await again('wait_for_review', { review_id })).toMatchObject({ decision: 'approved' });
  await shot('mcp-approved');
  expect(errors).toEqual([]);

  // The page outlives the agent's host, and the link stays the same.
  await Promise.all(clients.splice(0).map((c) => c.close()));
  expect((await fetch(link)).status).toBe(200);
  expect(await (await connect())('open_review')).toMatchObject({ link, already_open: true });
});
