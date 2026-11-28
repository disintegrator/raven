/// <reference lib="dom" />
// The review's header and what it opens, in a real browser on the page the real server gives: the
// page itself (its title, the theme it follows, what it says when its server has gone), the review's
// answer while a command waits for it, the comments sheet, and what the app says at its foot. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { defaultSettings } from '@raven/core';
import type { CommentAnchor } from '@raven/protocol';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';
import { call, comment, raven, repository as checkout, review, stopWorlds, until, world } from './world.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-header-'));
const offline = async () => { throw new Error('offline'); };
const WHO = 'The command that opened this review';

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
  stopWorlds();
});

/** Two files, one of them with a new function, and a lockfile the rules skip. */
function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': 'package app\n\nfunc Measure(n int) int {\n\treturn n\n}\n', 'square.go': 'package app\n\ntype Square struct{ side int }\n', 'package-lock.json': '{ "lockfileVersion": 3 }\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'square.go': 'package app\n\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(2)\n}\n', 'shape.go': 'package app\n\n// Measure gives n back.\nfunc Measure(n int) int {\n\treturn n\n}\n', 'package-lock.json': '{ "lockfileVersion": 3, "packages": {} }\n' });
  return repo;
}
const settings = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
async function open(waiting: boolean, colorScheme: 'light' | 'dark' = 'dark'): Promise<{ page: Page; served: Served }> {
  const served = await serve({ dir: repository().dir, base: 'base', head: 'HEAD', title: 'Count the squares', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline }, ...(waiting ? { waiting: { who: WHO } } : {}) });
  servers.push(served);
  const page = await browser!.newPage({ viewport: { width: 1400, height: 900 }, colorScheme });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.getByRole('heading', { level: 1, name: 'Count the squares' }).waitFor();
  return { page, served };
}
/** A comment written as the page would write it, from beside a line: that is another part of the app. The page is then opened again. */
async function writeComment(page: Page, served: Served, body: string, anchor: CommentAnchor = { path: 'square.go', side: 'new', line: 6 }) {
  const url = new URL(served.url);
  const at = { port: Number(url.port), base: '', token: url.searchParams.get('t')! };
  const id = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  await call(at, '/api/rpc/comment.upsert', { changeSetId: id, anchor, body });
  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Count the squares' }).waitFor();
}
const sheetButtons = (page: Page) => page.getByRole('dialog').getByRole('button').evaluateAll((buttons) => buttons.map((b) => b.textContent));
/** What the app says at its foot. */
const said = (page: Page, text: string | RegExp) => page.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();

test('the page says somebody is waiting, takes the comments as the answer, and closes', { skip }, async () => {
  const { page, served } = await open(true);
  assert.equal(await page.title(), 'Count the squares');
  const bar = page.getByRole('group', { name: 'Answer this review' });
  await bar.getByText(`${WHO} is waiting for your answer: comments, or approval with none.`).waitFor();

  // With nothing written, the answer on offer is approval. Looking is not answering.
  await bar.getByRole('button', { name: 'Answer' }).click();
  const sheet = page.getByRole('dialog', { name: 'Your answer' });
  await sheet.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('sheet'), 'comments');
  assert.deepEqual(await sheetButtons(page), ['Close', 'Approve with no comments']);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });

  // A comment written in the page changes what the answer is, and the bar says so at once.
  await page.locator('[data-place="square.go"]').waitFor();
  await page.locator('[data-place] [data-line]:not([data-line="remove"])[data-n="6"]').hover();
  await page.getByRole('button', { name: 'Comment on line 6', exact: true }).click();
  const composer = page.getByRole('form', { name: 'Comment on line 6' });
  await composer.getByRole('textbox').fill('Should this count sides, not squares?');
  await composer.getByRole('button', { name: 'Add comment on line 6' }).click();
  await bar.getByText(/You have 1 comment to send\./).waitFor();
  assert.equal(await page.getByTitle('Comments not sent yet').innerText(), '1');
  await bar.getByRole('button', { name: 'Answer' }).click();
  await sheet.getByText('Should this count sides, not squares?').waitFor();
  await sheet.getByText('Sending gives this comment to the command that opened this review and ends this review.').waitFor();
  assert.deepEqual(await sheetButtons(page), ['Close', 'Remove', 'Send 1 comment', 'Copy as Markdown']);

  await sheet.getByRole('button', { name: 'Send 1 comment' }).click();
  await page.getByRole('heading', { level: 1, name: 'Sent 1 comment' }).waitFor();
  assert.match(await page.locator('[data-ended]').innerText(), /The command that opened this review has it, and this review is closed\..*You can close this tab\./s);
  assert.equal(await page.locator('.raven-root header, [role="dialog"], [data-slot="toast"]').count(), 0, 'nothing of the review is left to press');
  assert.equal(await page.getByRole('button').count(), 0);
  const answer = await served.answer;
  assert.ok(answer.decision === 'commented' && answer.markdown.includes('Should this count sides, not squares?'));
  // The server going away after an answer is not reported as a fault.
  await served.close();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#raven-gone').count(), 0);
  await page.close();
});

test("the page follows the system's theme, live; and when its server has gone, it says so", { skip }, async () => {
  const { page, served } = await open(false, 'light');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const app = () => page.locator('.raven-root > div').first().evaluate((e) => getComputedStyle(e).backgroundColor);
  assert.equal(await background(), 'rgb(255, 255, 255)');
  const lightApp = await app();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)');
  assert.notEqual(await app(), lightApp, 'the app follows too');
  // The address still names no theme: the page goes on following the system.
  assert.equal(new URL(page.url()).searchParams.get('theme'), null);

  // The command ends while the page is open: the next thing the page asks cannot be answered.
  await served.close();
  await page.locator('a[data-file="shape.go"]').click();
  const gone = page.locator('#raven-gone');
  await gone.waitFor();
  assert.equal(await gone.getAttribute('role'), 'alert');
  assert.match(await gone.innerText(), /This review cannot be reached\. If its command has ended, run it again for a new link: your marks and your comments are kept\./);
  await gone.getByRole('button', { name: 'Try again' }).waitFor();
  await page.close();
});

test('approval with no comments is one press in the answer sheet', { skip }, async () => {
  const { page, served } = await open(true);
  await page.getByRole('group', { name: 'Answer this review' }).getByRole('button', { name: 'Answer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve with no comments' }).click();
  await page.getByRole('heading', { level: 1, name: 'Approved with no comments' }).waitFor();
  await page.getByText(`${WHO} has been told, and this review is closed.`).waitFor();
  assert.deepEqual(await served.answer, { decision: 'approved' });
  await page.close();
});

test('with nobody waiting there is no answer to give: the comments can be read, copied and taken away', { skip }, async () => {
  const { page, served } = await open(false, 'light');
  await writeComment(page, served, 'Why give it back unchanged?', { path: 'shape.go', side: 'new', line: 5 });
  await writeComment(page, served, 'Unexported on purpose?', { path: 'square.go', side: 'old', line: 3 });
  assert.equal(await page.getByRole('group', { name: 'Answer this review' }).count(), 0);
  assert.equal(await page.getByTitle('Comments not sent yet').innerText(), '2');

  await page.getByRole('button', { name: /^Comments/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Comments' });
  await sheet.getByText('No agents in this workspace to send to.').waitFor();
  // Not sent first, then by file and line: each where it is, and how it stands.
  const where = await sheet.locator('[data-comment]').evaluateAll((items) => items.map((li) => li.firstElementChild!.textContent));
  assert.deepEqual(where, ['shape.go:5not sentRemove', 'square.go:3 (removed code)not sentRemove']);
  assert.equal(await sheet.getByRole('button', { name: 'Send 2 to the agent' }).isDisabled(), true);

  // Copied as Markdown, which says so.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await sheet.getByRole('button', { name: 'Copy as Markdown' }).click();
  await said(page, 'Copied as Markdown.');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Why give it back unchanged\?[\s\S]*Unexported on purpose\?/);

  // A comment not sent yet can be taken away.
  await sheet.getByRole('button', { name: 'Remove the comment on square.go:3: Unexported on purpose?' }).click();
  await sheet.locator('[data-comment]').nth(1).waitFor({ state: 'detached' });
  assert.equal(await page.getByTitle('Comments not sent yet').innerText(), '1');
  await sheet.getByRole('button', { name: 'Send 1 to the agent' }).waitFor();
  await page.reload();
  await page.getByRole('dialog', { name: 'Comments' }).getByText('Why give it back unchanged?').waitFor();
  assert.equal(await page.locator('[data-comment]').count(), 1);
  await page.close();
});

test('what is done says so at the foot of the app, and nowhere else on the page', { skip }, async () => {
  const { page } = await open(false);
  // The app in a frame of the page, as in Paseo's panel: what it says is in the frame.
  await page.addStyleTag({ content: '#app { position: fixed !important; inset: 120px auto auto 200px !important; width: 900px !important; height: 600px !important; }' });
  await page.getByRole('radio', { name: 'Files' }).click();
  await said(page, 'Files view. Same place: square.go.');
  const toast = await page.locator('[data-slot="toast"]').boundingBox();
  const app = await page.locator('.raven-root').boundingBox();
  assert.ok(toast && app);
  assert.ok(toast.x >= app.x && toast.x + toast.width <= app.x + app.width, 'within the app across');
  assert.ok(toast.y + toast.height <= app.y + app.height && toast.y + toast.height >= app.y + app.height - 40, 'at the foot of the app');
  // The file that was open stays open in the other way of listing.
  assert.equal(new URL(page.url()).searchParams.get('file'), 'square.go');

  // A rule, added: the sheet stays, and says what came of it.
  await page.getByRole('button', { name: /^Rules/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Rules for generated files' });
  await sheet.getByRole('textbox', { name: 'Pattern' }).fill('*.go');
  await sheet.getByRole('button', { name: 'Add rule' }).click();
  await said(page, 'Rule added. Skipped now: 3 files.');
  await sheet.getByRole('button', { name: 'Remove the rule for *.go' }).click();
  await sheet.getByText('No rules mention review or linguist-generated.').waitFor();
  await page.keyboard.press('Escape');

  // A skipped file shown once.
  await page.getByRole('button', { name: /Skipped by rules/ }).click();
  await page.getByRole('button', { name: 'Show package-lock.json once' }).click();
  await said(page, 'package-lock.json is shown for this review only.');
  await page.close();
});

test('with the background process, the page stays across commands and shows when one is waiting', { skip }, async () => {
  const w = await world('', false);
  const repo = checkout();
  const first = review(w, repo);
  const page = await browser!.newPage({ viewport: { width: 1400, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  const at = await first.link;
  await page.goto(at.url);
  const waiting = page.getByRole('group', { name: 'Answer this review' });
  const ready = page.getByRole('group', { name: 'Your answer' });
  const unsent = page.getByTitle('Comments not sent yet');
  await waiting.getByText('A command is waiting for your answer: comments, or approval with none.', { exact: true }).waitFor({ timeout: 10_000 });

  // Comments are sent to the command that waits. The page does not close: there is more to read.
  await comment(at, 'Why twice?');
  await page.reload();
  await waiting.getByText(/You have 1 comment to send\./).waitFor({ timeout: 10_000 });
  await waiting.getByRole('button', { name: 'Answer' }).click();
  const sheet = page.getByRole('dialog', { name: 'Your answer' });
  await sheet.getByText('Sending gives this comment to a command. Run the review again to see what was done about it.').waitFor();
  await sheet.getByRole('button', { name: 'Send 1 comment', exact: true }).click();
  await said(page, 'Sent 1 comment to a command.');
  assert.match((await first.done).out, /Why twice\?/);
  await waiting.waitFor({ state: 'detached', timeout: 10_000 });
  assert.equal(await page.locator('[data-ended]').count(), 0, 'the review has not ended');
  assert.equal(await unsent.innerText(), '0', 'nothing is left unsent');

  // Nobody is asking now. An answer can be given ahead: it waits for the next command.
  await page.getByRole('button', { name: /^Comments/ }).click();
  await sheet.getByText('No command is asking for this review right now. Approval is kept as your answer for the next one that does.').waitFor();
  await sheet.getByRole('button', { name: 'Approve with no comments when asked' }).click();
  await ready.getByText('Your approval goes to the next command that asks for this review.', { exact: true }).waitFor({ timeout: 10_000 });
  await ready.getByRole('button', { name: 'Take it back' }).waitFor();
  const second = review(w, repo);
  assert.deepEqual(await second.done.then(({ code, out }) => [code, out]), [0, 'The reviewer approved this change with no comments.\n']);
  await ready.waitFor({ state: 'detached', timeout: 10_000 });

  // Taken back before anybody asks, it reaches nobody.
  await page.getByRole('button', { name: /^Comments/ }).click();
  await sheet.getByRole('button', { name: 'Approve with no comments when asked' }).click();
  await ready.getByRole('button', { name: 'Take it back' }).click();
  await ready.waitFor({ state: 'detached', timeout: 10_000 });

  // A command that starts waiting shows up on the page by itself, and one that stops goes.
  const third = review(w, repo);
  await third.link;
  await waiting.waitFor({ timeout: 10_000 });
  third.child.kill('SIGINT');
  assert.equal((await third.done).code, 3);
  await waiting.waitFor({ state: 'detached', timeout: 10_000 });

  // The background process ends: the page says that it cannot be reached.
  raven(w, 'background', 'stop');
  await page.locator('#raven-gone').waitFor({ timeout: 10_000 });
  assert.ok(await until(() => /not running/.test(raven(w, 'background', 'status').stdout)));
  await page.close();
});
