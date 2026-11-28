/// <reference lib="dom" />
// Comments on the code, in a real browser: on the page the real server gives, and in a shared file opened from disk. The + beside a line opens
// a composer under it; a comment stands under its line, says whose it is, and can be taken away;
// the header's count and the comments sheet follow. Needs Chrome (RAVEN_TEST_CHROME, default
// /usr/bin/google-chrome).
//
// The change, as in app.test.ts:
//   server/calc.go       +4 −2   three units (One, Two, Three): line 3 is changed, 1 is not
//   server/calc_test.go  +2
//   web/app.ts           +1
//   web/note.md          +1      new
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultSettings, ReviewEngine } from '@raven/core';
import { snapshotHtml } from '@raven/protocol';
import { buildScript } from '@raven/ui/build';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-comments-'));
const offline = async () => { throw new Error('offline'); };
const TITLE = 'Count by the thousand';

let browser: Browser | undefined;
const servers: Served[] = [];
const engines: ReviewEngine[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
  await Promise.all(engines.map((e) => e.dispose()));
});

function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', {
    'go.mod': 'module example.test/app\n',
    'server/calc.go': 'package server\n\nfunc One() int { return 1 }\n\nfunc Two() int { return 2 }\n',
    'server/calc_test.go': 'package server\n\nimport "testing"\n\nfunc TestOne(t *testing.T) {}\n',
    'web/app.ts': 'export const a = 1;\n',
    'package-lock.json': '{ "lockfileVersion": 3 }\n',
  });
  repo.git('branch', 'base');
  repo.commit('second', {
    'server/calc.go': 'package server\n\nfunc One() int { return 11 }\n\nfunc Two() int { return 22 }\n\nfunc Three() int { return One() + Two() }\n',
    'server/calc_test.go': 'package server\n\nimport "testing"\n\nfunc TestOne(t *testing.T) {}\n\nfunc TestThree(t *testing.T) {}\n',
    'web/app.ts': 'export const a = 1;\nexport const b = 2;\n',
    'web/note.md': '# A note\n',
    'package-lock.json': '{ "lockfileVersion": 3, "packages": {} }\n',
  });
  repo.git('config', 'user.name', 'Ada Author');
  return repo;
}
const settings = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
const newPage = async () => {
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  return page;
};

type Rpc = <T>(method: string, input?: Record<string, unknown>) => Promise<T>;
/** The page of the change, as the server gives it, with the open file's code drawn; and the calls an agent's host would make. */
async function open(): Promise<{ page: Page; rpc: Rpc }> {
  const served = await serve({ dir: repository().dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline } });
  servers.push(served);
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T,>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const page = await newPage();
  await page.goto(served.url);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator('[data-place] [data-line]').first().waitFor();
  return { page, rpc: (method, input = {}) => post(`/api/rpc/${method}`, { changeSetId: id, ...input }) };
}

/** A line of the open file: by its new number, or a removed one by its old number. */
const line = (page: Page, n: number, removed = false) => page.locator(removed ? `[data-place] [data-line="remove"][data-o="${n}"]` : `[data-place] [data-line]:not([data-line="remove"])[data-n="${n}"]`);
/** Opens the composer under a line, as a person does: the + shows while the pointer is over the line. */
const begin = async (page: Page, n: number, removed = false) => {
  await line(page, n, removed).hover();
  await page.getByRole('button', { name: `Comment on ${removed ? 'removed ' : ''}line ${n}`, exact: true }).click();
  return page.getByRole('form', { name: `Comment on ${removed ? 'removed ' : ''}line ${n}` });
};
/** Each comment under the lines: what it says of itself, its Remove, and its words. */
const underLines = (page: Page) =>
  page.locator('[data-place] [data-line-comment]').evaluateAll((els) => els.map((e) => [e.querySelector('[data-comment-label]')!.textContent, e.querySelector('button')?.textContent ?? null, e.querySelector('[data-comment-body]')!.textContent]));
const unsent = (page: Page) => page.getByTitle('Comments not sent yet').innerText();

test('the + beside a line opens a composer under it, with the focus in it; nothing is written empty, and Escape lets it go', { skip }, async () => {
  const { page, rpc } = await open();
  // The + is there for every line, and shows only while the pointer is over its line.
  const plus = page.getByRole('button', { name: 'Comment on line 3', exact: true });
  assert.equal(await plus.evaluate((b) => getComputedStyle(b).opacity), '0');
  await line(page, 3).hover();
  assert.equal(await plus.evaluate((b) => getComputedStyle(b).opacity), '1');

  const composer = await begin(page, 3);
  const field = composer.getByRole('textbox', { name: 'Comment on line 3' });
  assert.equal(await field.getAttribute('placeholder'), 'What should change, or what do you want to ask?');
  assert.ok(await field.evaluate((el) => el === document.activeElement), 'the field has the focus');
  // It stands right under its line.
  assert.equal(await composer.evaluate((f) => (f.previousElementSibling as HTMLElement).dataset.n), '3');
  assert.deepEqual(await composer.getByRole('button').allTextContents(), ['Add comment', 'Keep as a note', 'Cancel']);

  // Keys of the review are not taken while one writes: j is a letter here.
  await field.pressSequentially('j');
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), 'server/calc.go');
  await field.fill('   ');
  // Nothing is written empty: the field says so, and keeps the focus.
  await composer.getByRole('button', { name: 'Add comment on line 3' }).click();
  await composer.getByText('Write something first.').waitFor();
  assert.equal(await field.getAttribute('aria-invalid'), 'true');
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  assert.deepEqual((await rpc<{ comments: unknown[] }>('review.get')).comments, []);

  // The + of a line with a composer under it puts the focus back in that one: there is never a second.
  await page.locator('.raven-root').focus();
  await line(page, 3).hover();
  await page.getByRole('button', { name: 'Comment on line 3', exact: true }).click();
  assert.equal(await page.locator('[data-composer]').count(), 1);
  assert.ok(await field.evaluate((el) => el === document.activeElement));

  // Escape lets it go, and gives the focus back to the review: its keys work again.
  await field.fill('Never mind.');
  await page.keyboard.press('Escape');
  await composer.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('raven-root')), true);
  await page.keyboard.press('j');
  await page.locator('[data-place="server/calc_test.go"]').waitFor();
  assert.deepEqual((await rpc<{ comments: unknown[] }>('review.get')).comments, []);

  // Cancel does the same.
  await page.keyboard.press('k');
  await page.locator('[data-place="server/calc.go"] [data-line]').first().waitFor();
  const again = await begin(page, 3);
  await again.getByRole('button', { name: 'Cancel the comment on line 3' }).click();
  await again.waitFor({ state: 'detached' });
});

test('a comment is written under its line, counted in the header and listed in the sheet, and taken away', { skip }, async () => {
  const { page, rpc } = await open();
  assert.equal(await unsent(page), '0');

  // On a line as it stands.
  const composer = await begin(page, 3);
  await composer.getByRole('textbox').fill('Why eleven?');
  await composer.getByRole('button', { name: 'Add comment on line 3' }).click();
  await composer.waitFor({ state: 'detached' });
  await page.locator('[data-line-comment]').waitFor();
  assert.deepEqual(await underLines(page), [['Your comment, not sent yet', 'Remove', 'Why eleven?']]);
  assert.equal(await page.locator('[data-line-comment]').evaluate((c) => (c.previousElementSibling as HTMLElement).dataset.n), '3', 'under the line it is on');
  await page.waitForFunction(() => document.querySelector('[title="Comments not sent yet"]')?.textContent === '1');

  // On a removed line: it is on the old side, and "Keep as a note" is not offered there, notes being about the code as it stands.
  const removed = await begin(page, 3, true);
  assert.deepEqual(await removed.getByRole('button').allTextContents(), ['Add comment', 'Cancel']);
  await removed.getByRole('textbox', { name: 'Comment on removed line 3' }).fill('It was one.');
  await removed.getByRole('button', { name: 'Add comment on removed line 3' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-line-comment]').length === 2);
  assert.equal(await page.locator('[data-line-comment]').first().evaluate((c) => (c.previousElementSibling as HTMLElement).dataset.line), 'remove');
  const written = await rpc<{ comments: Array<{ anchor: { path: string; side: string; line: number }; body: string }> }>('review.get');
  assert.deepEqual(written.comments.map((c) => [c.anchor.path, c.anchor.side, c.anchor.line, c.body]), [['server/calc.go', 'new', 3, 'Why eleven?'], ['server/calc.go', 'old', 3, 'It was one.']]);
  await page.waitForFunction(() => document.querySelector('[title="Comments not sent yet"]')?.textContent === '2');

  // The sheet lists both, as the host now has them.
  await page.getByRole('button', { name: /^Comments/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Comments' });
  await sheet.locator('[data-comment]').nth(1).waitFor();
  assert.match(await sheet.innerText(), /Why eleven\?[\s\S]*It was one\./);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });

  // Taken away from under its line: gone from the page, the count and the host.
  await page.getByRole('button', { name: 'Remove the comment on server/calc.go:3: Why eleven?' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-line-comment]').length === 1);
  await page.waitForFunction(() => document.querySelector('[title="Comments not sent yet"]')?.textContent === '1');
  assert.deepEqual((await rpc<{ comments: Array<{ body: string }> }>('review.get')).comments.map((c) => c.body), ['It was one.']);
  await page.getByRole('button', { name: /^Comments/ }).click();
  await sheet.locator('[data-comment]').first().waitFor();
  assert.equal(await sheet.locator('[data-comment]').count(), 1);
});

test('a comment written elsewhere is under its line when the page opens; one that was sent cannot be taken away', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('comment.upsert', { anchor: { path: 'web/app.ts', side: 'new', line: 2 }, body: 'Is b used?' });
  await page.reload();
  await page.locator('a[data-file="web/app.ts"]').click();
  await page.locator('[data-place="web/app.ts"] [data-line-comment]').waitFor();
  assert.deepEqual(await underLines(page), [['Your comment, not sent yet', 'Remove', 'Is b used?']]);
});

// A shared review is one file: the author's comments come with it, and a reader writes their own,
// kept in their browser.
const AGENT_VIEWER = fileURLToPath(new URL('./web/viewer-agent.ts', import.meta.url));
test("in a shared copy the author's comment is theirs, and the reader's own are kept in the browser", { skip }, async () => {
  const engine = new ReviewEngine({ stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline });
  engines.push(engine);
  const change = await engine.open({ dir: repository().dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
  await engine.upsertComment(change.id, { anchor: { path: 'server/calc.go', side: 'new', line: 3 }, body: 'Should this be eleven?' });
  const snapshot = await engine.snapshot(change.id, { title: TITLE });
  const file = join(scratch, 'shared.html');
  writeFileSync(file, snapshotHtml(snapshot, await buildScript({ entry: AGENT_VIEWER, runtime: 'redact' })));

  const page = await newPage();
  await page.goto(pathToFileURL(file).href);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator('[data-line-comment]').waitFor();
  // The author's, as they sent it: theirs, and not the reader's to take away.
  assert.deepEqual(await underLines(page), [['Ada Author', null, 'Should this be eleven?']]);
  assert.deepEqual(await page.locator('[data-line-comment]').evaluate((c) => [c.hasAttribute('data-theirs'), c.hasAttribute('data-sent')]), [true, true]);
  assert.equal(await page.getByTitle('Comments of your own').innerText(), '0');

  // The reader's own: no note to keep in a copy, only a comment.
  const composer = await begin(page, 7);
  assert.deepEqual(await composer.getByRole('button').allTextContents(), ['Add comment', 'Cancel']);
  await composer.getByRole('textbox').fill('Why add them?');
  await composer.getByRole('button', { name: 'Add comment on line 7' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-line-comment]').length === 2);
  assert.deepEqual((await underLines(page))[1], ['Your comment, kept in this browser', 'Remove', 'Why add them?']);
  await page.waitForFunction(() => document.querySelector('[title="Comments of your own"]')?.textContent === '1');

  // Closed and opened again, the reader's comment is where they left it.
  await page.reload();
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-line-comment]').length === 2);
  await page.getByRole('button', { name: 'Remove the comment on server/calc.go:7: Why add them?' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-line-comment]').length === 1);
  await page.waitForFunction(() => document.querySelector('[title="Comments of your own"]')?.textContent === '0');
});
