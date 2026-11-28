/// <reference lib="dom" />
// A review that somebody is waiting on, in a real browser: the page says so, takes the answer, and
// says it is closed. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { defaultSettings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.RAVEN_TEST_SHOTS;
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-answer-'));
process.env.XDG_STATE_HOME = join(scratch, 'state');
const WHO = 'The command that opened this review';

let browser: Browser | undefined;
const servers: Served[] = [];

function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': 'package app\n\nfunc Measure(n int) int {\n\treturn n\n}\n', 'square.go': 'package app\n\ntype Square struct{ side int }\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'square.go': 'package app\n\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(2)\n}\n', 'shape.go': 'package app\n\n// Measure gives n back.\nfunc Measure(n int) int {\n\treturn n\n}\n' });
  return repo;
}
async function open(waiting: boolean, colorScheme: 'light' | 'dark' = 'dark'): Promise<{ page: Page; served: Served }> {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repository().dir, base: 'base', head: 'HEAD', title: 'Count the squares', port: 0, host: '127.0.0.1', engine: { settings, gh: async () => { throw new Error('offline'); } }, ...(waiting ? { waiting: { who: WHO } } : {}) });
  servers.push(served);
  const page = await browser!.newPage({ viewport: { width: 1400, height: 900 }, colorScheme });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.waitForSelector('.p-home .seg-h');
  return { page, served };
}
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};

before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

test('the page says somebody is waiting, takes the comments as the answer, and closes', { skip }, async () => {
  const { page, served } = await open(true);
  assert.equal(await page.title(), 'Count the squares');
  const bar = page.locator('.waitbar');
  assert.equal(await bar.locator('span').textContent(), `${WHO} is waiting for your answer: comments, or approval with none.`);
  await shot(page, 'answer-1-waiting');

  // With nothing written, the answer on offer is approval. Looking is not answering.
  await bar.locator('button', { hasText: 'Answer' }).click();
  assert.equal(await page.textContent('.sheet-h h2'), 'Your answer');
  assert.deepEqual(await page.locator('.sheet .crow button').allTextContents(), ['Approve with no comments']);
  await page.keyboard.press('Escape');

  // A comment changes what the answer is.
  await page.click('.p-home .ln[data-n="6"] .cbtn');
  await page.fill('.composer textarea', 'Should this count sides, not squares?');
  await page.click('.composer .btn.pri');
  await page.waitForFunction(() => /You have 1 comment to send\./.test(document.querySelector('.waitbar span')?.textContent ?? ''));
  await bar.locator('button', { hasText: 'Answer' }).click();
  const sheet = (await page.textContent('.sheet'))!;
  assert.match(sheet, /Should this count sides, not squares\?/);
  assert.match(sheet, /Sending gives this comment to the command that opened this review and ends this review\./);
  assert.deepEqual(await page.locator('.sheet .crow button').allTextContents(), ['Send 1 comment', 'Copy as Markdown']);
  await shot(page, 'answer-2-sheet');

  await page.locator('.sheet .crow button', { hasText: 'Send 1 comment' }).click();
  await page.waitForSelector('.finished');
  assert.equal(await page.textContent('.finished h1'), 'Sent 1 comment');
  assert.match((await page.textContent('.finished'))!, /The command that opened this review has it, and this review is closed\..*You can close this tab\./);
  assert.equal(await page.locator('.head, .sheet, .toast').count(), 0, 'nothing of the review is left to press');
  await shot(page, 'answer-3-closed');
  const answer = await served.answer;
  assert.ok(answer.decision === 'commented' && answer.markdown.includes('Should this count sides, not squares?'));
  // The server going away after an answer is not reported as a fault.
  await served.close();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#raven-gone').count(), 0);
  await page.close();
});

test('approval with no comments is one press in the answer sheet', { skip }, async () => {
  const { page, served } = await open(true);
  await page.click('.waitbar button');
  await page.locator('.sheet .crow button', { hasText: 'Approve with no comments' }).click();
  await page.waitForSelector('.finished');
  assert.equal(await page.textContent('.finished h1'), 'Approved with no comments');
  assert.deepEqual(await served.answer, { decision: 'approved' });
  await page.close();
});

test('with nobody waiting there is no answer to give, and a server that has gone is said so', { skip }, async () => {
  const { page, served } = await open(false, 'light');
  assert.equal(await page.locator('.waitbar').count(), 0);
  // The page follows the system's theme, live.
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(await background(), 'rgb(255, 255, 255)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)');
  // Comments can still be written and copied.
  await page.click('.btn:has-text("Comments")');
  assert.match((await page.textContent('.sheet'))!, /No agents in this workspace to send to\./);
  await page.keyboard.press('Escape');

  // The command ends while the page is open: the next thing the page asks cannot be answered.
  await served.close();
  await page.click('.p-out .fr[data-file="shape.go"]');
  await page.waitForSelector('#raven-gone');
  assert.match((await page.textContent('#raven-gone'))!, /This review cannot be reached\. If its command has ended, run it again for a new link: your marks and your comments are kept\./);
  await shot(page, 'answer-4-gone');
  await page.close();
});

test('with the background process, the page stays across commands and shows when one is waiting', { skip }, async () => {
  const { call: _call, raven, repository: checkout, review, until, world } = await import('./world.ts');
  void _call;
  const w = await world('', false);
  const repo = checkout();
  const first = review(w, repo);
  const page = await browser!.newPage({ viewport: { width: 1400, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto((await first.link).url);
  await page.waitForSelector('.p-home .seg-h');
  const bar = page.locator('.waitbar span');
  const barSays = (re: RegExp) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.waitbar span')?.textContent ?? ''), re.source, { timeout: 10_000 });
  const barGone = () => page.waitForFunction(() => !document.querySelector('.waitbar'), undefined, { timeout: 10_000 });
  await barSays(/^A command is waiting for your answer: comments, or approval with none\.$/);

  // Comments are sent to the command that waits. The page does not close: there is more to read.
  await page.click('.p-home .ln[data-n="5"] .cbtn');
  await page.fill('.composer textarea', 'Why twice?');
  await page.click('.composer .btn.pri');
  await barSays(/You have 1 comment to send\./);
  await page.click('.waitbar button');
  assert.match((await page.textContent('.sheet'))!, /Sending gives this comment to a command\. Run the review again to see what was done about it\./);
  await page.locator('.sheet .crow button', { hasText: /^Send 1 comment$/ }).click();
  await page.waitForFunction(() => /Sent 1 comment to a command\./.test(document.querySelector('.toast')?.textContent ?? ''));
  assert.match((await first.done).out, /Why twice\?/);
  assert.equal(await page.locator('.finished').count(), 0);
  await barGone();
  assert.equal(await page.textContent('.btn:has-text("Comments") .count'), '0', 'nothing is left unsent');
  await shot(page, 'answer-5-stays');

  // Nobody is asking now. An answer can be given ahead: it waits for the next command.
  await page.click('.btn:has-text("Comments")');
  assert.match((await page.textContent('.sheet'))!, /No command is asking for this review right now\. Approval is kept as your answer for the next one that does\./);
  await page.locator('.sheet .crow button', { hasText: 'Approve with no comments when asked' }).click();
  await barSays(/^Your approval goes to the next command that asks for this review\.$/);
  assert.equal(await page.textContent('.waitbar button'), 'Take it back');
  await shot(page, 'answer-6-ready');
  const second = review(w, repo);
  assert.deepEqual(await second.done.then(({ code, out }) => [code, out]), [0, 'The reviewer approved this change with no comments.\n']);
  await barGone();

  // Taken back before anybody asks, it reaches nobody.
  await page.click('.btn:has-text("Comments")');
  await page.locator('.sheet .crow button', { hasText: 'Approve with no comments when asked' }).click();
  await barSays(/Your approval goes to the next command/);
  await page.click('.waitbar button');
  await barGone();

  // A command that starts waiting shows up on the page by itself, and one that stops goes.
  const third = review(w, repo);
  await third.link;
  await barSays(/^A command is waiting for your answer/);
  third.child.kill('SIGINT');
  assert.equal((await third.done).code, 3);
  await barGone();
  assert.equal(await bar.count(), 0);

  // The background process ends: the page says that it cannot be reached.
  raven(w, 'background', 'stop');
  await page.waitForSelector('#raven-gone', { timeout: 10_000 });
  assert.ok(await until(() => /not running/.test(raven(w, 'background', 'status').stdout)));
  await page.close();
});
