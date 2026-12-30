/// <reference lib="dom" />
// The review's page as raven host gives it, in Chrome, in a frame like the one its host shows it in: no
// origin of its own, nothing it may call, and one port for everything. The page around it stands in
// for the host's: it forwards what the frame asks to a real `raven host`, and sends an answer only when
// the "reviewer" agrees. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import type { ChangeSetSummary, Inquiry } from '@raven/protocol';
import { chromium, type Browser, type FrameLocator, type Page } from 'playwright-core';
import { hostIn, stopHosts, type Host } from './hosting.ts';
import { repository, world } from './world.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const WAIT = { timeout: 10_000 };

let browser: Browser | undefined;
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  stopHosts();
  await browser?.close();
});

interface Shown { p: Page; frame: FrameLocator; h: Host; sent: string[]; asked: string[]; agree: { yes: boolean } }
async function shown(): Promise<Shown> {
  const repo = repository();
  repo.git('branch', '-f', 'main', 'base');
  const h = hostIn(await world('', false), repo.dir);
  const { html } = await h.ask<{ html: string }>('frame');
  const p = await browser!.newPage({ viewport: { width: 1200, height: 800 } });
  p.setDefaultTimeout(WAIT.timeout);
  p.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  const sent: string[] = [];
  const asked: string[] = [];
  const agree = { yes: true };
  await p.exposeFunction('toHost', async (method: string, input: object) => {
    asked.push(method);
    try {
      if (method !== 'prepare') return { result: await h.ask(method, input) };
      const { ticket, text } = await h.ask<{ ticket: string; text: string }>('prepare', input);
      if (!agree.yes) return { error: 'Not sent.' };
      sent.push(text);
      return { result: await h.ask('ack', { ticket }) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  });
  // As its host serves it: from an address of the host's, in a sandbox that is not that address's origin.
  await p.route('http://host.test/**', (route) => new URL(route.request().url()).pathname === '/frame'
    ? route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'" }, body: html })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style><body></body>' }));
  await p.goto('http://host.test/');
  await p.evaluate(() => {
    const el = document.createElement('iframe');
    el.setAttribute('sandbox', 'allow-scripts allow-forms');
    addEventListener('message', (e) => {
      if (e.source !== el.contentWindow || e.origin !== 'null' || (e.data as { kind?: string }).kind !== 'raven.ready') return;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = async ({ data }: MessageEvent<{ id: number; method: string; input: object }>) => {
        port1.postMessage({ id: data.id, ...(await (window as unknown as { toHost(m: string, i: object): Promise<object> }).toHost(data.method, data.input)) });
      };
      el.contentWindow!.postMessage({ kind: 'raven.connect', version: 1 }, '*', [port2]);
    });
    el.src = '/frame';
    document.body.append(el);
  });
  const frame = p.frameLocator('iframe');
  await frame.locator('h1').filter({ hasText: 'feature' }).waitFor();
  return { p, frame, h, sent, asked, agree };
}

test('the review is read, commented on and answered to the conversation, which asks first', { skip }, async () => {
  const { p, frame, h, sent, asked, agree } = await shown();
  assert.equal(await frame.getByRole('button', { name: 'Share' }).count(), 0, 'its host saves no files');
  assert.equal(await frame.getByText('is waiting for your answer').count(), 0, 'nobody waits: the answer goes there at once');

  const { id: changeSetId } = await h.ask<ChangeSetSummary>('open');
  // Written through the form, which a frame that may not submit forms would drop.
  await frame.getByRole('button', { name: 'Comment on line 5', exact: true }).click();
  await frame.getByRole('textbox', { name: 'Comment on line 5' }).fill('Why twice?');
  await frame.getByRole('button', { name: 'Add comment on line 5' }).click();
  await frame.getByText('Your comment, not sent yet').waitFor();

  await frame.getByRole('button', { name: /^Comments/ }).click();
  const sheet = frame.getByRole('dialog', { name: 'Your answer' });
  await sheet.getByText('This comment goes to this conversation, once you have seen what is sent. The review stays open.').waitFor();
  agree.yes = false;
  await sheet.getByRole('button', { name: 'Send 1 comment' }).click();
  await frame.getByText('Not sent.', { exact: true }).waitFor();
  const comments = async () => (await h.ask<{ comments: Array<{ sent: boolean }> }>('rpc', { method: 'review.get', input: { changeSetId } })).comments.map((c) => c.sent);
  assert.deepEqual(await comments(), [false]);
  agree.yes = true;
  await sheet.getByRole('button', { name: 'Send 1 comment' }).click();
  await frame.getByText('Sent 1 comment to this conversation.').waitFor();
  assert.deepEqual(await comments(), [true]);
  assert.match(sent[0]!, /Why twice\?/);
  assert.deepEqual([...new Set(asked)].filter((m) => !['open', 'rpc', 'prepare'].includes(m)), [], 'the frame asks for nothing else');
  await p.close();
});

test('in a narrow pane every button of the header is in sight', { skip }, async () => {
  const { p, frame } = await shown();
  await p.setViewportSize({ width: 370, height: 800 });
  const comments = frame.getByRole('button', { name: /^Comments/ });
  for (const button of [comments, frame.getByRole('button', { name: /^Lookups/ })]) {
    const box = (await button.boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= 370, `from ${box.x}, ${box.width} wide`);
  }
  await comments.click();
  await frame.getByRole('dialog', { name: 'Your answer' }).waitFor();
  await p.close();
});

test('follow-ups are asked of the conversation, and the reply shows', { skip }, async () => {
  const { p, frame, h, sent } = await shown();
  const { id: changeSetId } = await h.ask<ChangeSetSummary>('open');
  const q = await h.ask<Inquiry>('inquiry', { title: 'What is Two?', summary: 'Twice One.', stops: [{ path: 'a.go', line: 5, body: 'It adds One twice.' }] });
  await h.ask('rpc', { method: 'threads.write', input: { changeSetId, on: { inquiry: q.id }, body: 'Why not double it?' } });
  await frame.getByText('You have 1 follow-up to ask. It goes to this conversation, once you have seen what is sent.').waitFor();
  await frame.getByRole('button', { name: 'Ask 1 follow-up' }).click();
  await frame.getByText('Asked 1 follow-up: this conversation has it.').waitFor();
  const id = /### Follow-up (\w+):/.exec(sent[0]!)![1]!;
  await h.ask('reply', { replies: [{ id, body: 'It could.' }] });
  await frame.getByText(/An agent replied to your follow-up/).first().waitFor();
  await p.close();
});
