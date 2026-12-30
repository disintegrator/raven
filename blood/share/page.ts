// A shared file in Chrome, from disk with nothing around it, and back into the review it came from.
//   RAVEN_BIN=out/raven bun test ./share/page.ts --timeout 30000
// RAVEN_PAGE names the page for a program that was built without one.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser, type BrowserContext, type Frame, type Page, chromium } from 'playwright-core';

import { at, checkout, clean, env, held, host, ok, review, run } from './scene.ts';

const built = join(import.meta.dir, '../web/dist/page.html');
if (!process.env.RAVEN_PAGE && existsSync(built)) env.RAVEN_PAGE = built;

const shots = process.env.RAVEN_TEST_SHOTS;
let c: ReturnType<typeof checkout>;
let file: string;
let copy: string;
let browser: Browser;
let context: BrowserContext;
let page: Page;
const noise: string[] = [];
const asked: string[] = [];

/** A browser that has never seen the review, with no network. */
async function reader(path: string, where: BrowserContext) {
  const p = await where.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => noise.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') noise.push(m.text()); });
  p.on('request', (r) => { if (!r.url().startsWith('blob:')) asked.push(r.url()); });
  await p.goto(pathToFileURL(path).href);
  await button(p, /^Save a copy/).waitFor();
  return p;
}
const fresh = async () => { const it = await browser.newContext({ offline: true, viewport: { width: 1280, height: 800 }, acceptDownloads: true }); return it; };
const button = (p: Page | Frame, name: RegExp) => p.getByRole('button', { name }).first();
/** Pressed with the mouse where it is drawn. */
async function press(p: Page, f: Page | Frame, name: RegExp) {
  const box = (await button(f, name).boundingBox())!;
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
const row = (p: Page | Frame, text: string) => p.locator('.row', { hasText: text }).first();
/** The panel of the name that was looked up. */
const looked = (p: Page | Frame) => p.getByRole('region', { name: 'name: A' }).first();
const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: join(shots, `share-${name}.png`) }); } };

/** The two are one page, with other reviews in it. */
function sameShell(one: string, two: string) {
  const [a, b] = [one, two].map((path) => readFileSync(path, 'utf8').replace(/(id="raven-data">)[^]*?<\/script>/, '$1</script>').replaceAll('hidden=""', 'hidden')
    .replace(/\s+/g, ' ').replace(/ ?(<\/body>|<\/html>|<head>|<html[^>]*>) ?/g, '$1').trim().toLowerCase()) as [string, string];
  let same = 0;
  while (same < a.length && a[same] === b[same]) same += 1;
  expect(a.slice(same, same + 80)).toBe(b.slice(same, same + 80));
}

beforeAll(async () => {
  c = checkout();
  host(c, [(snapshot_id) => ({ type: 'put_inquiry', snapshot_id, title: 'How it fits', summary: 'It calls `A`:\n\n```mermaid\nflowchart LR\n  B --> A\n```\n', numbered: true, stops: [{ path: 'b.go', lines: { start: 4, end: 4 }, body: 'The only caller of `A`.' }] })], true);
  browser = await chromium.launch({ executablePath: process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome' });
}, 60_000);
afterAll(async () => {
  await browser?.close();
  run(['background', 'stop']);
  clean();
});

test('the author shares from the page, with a comment and a name they looked up', async () => {
  const link = ok(['review', c.repo, '--no-wait', '--state', c.state]).trim();
  const own = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const p = await own.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => noise.push(e.message));
  await p.goto(link);
  const f = p.frames()[1]!;
  await button(f, /^a\.go/).waitFor();
  await press(p, f, /^a\.go/);
  await row(f, 'new()').locator('.t').click();
  await p.keyboard.press('c');
  await p.keyboard.type('Why new? <img src=x onerror="document.title=1">');
  await p.keyboard.press('Control+Enter');
  await f.locator('.card.comment', { hasText: 'Not sent' }).waitFor();
  await row(f, 'func A()').locator('.t').getByText('A', { exact: true }).click();
  await looked(f).waitFor();
  await shot(p, 'author');
  await press(p, f, /^Share$/);
  const saving = p.waitForEvent('download');
  await f.getByRole('button', { name: 'Save the file' }).click();
  const got = await saving;
  expect(got.suggestedFilename()).toBe('widgets-main.raven.html');
  file = join(c.dir, 'review.html');
  await got.saveAs(file);
  await own.close();
  // The command makes the same page around it, byte for byte but for how a browser writes it down.
  const other = join(c.dir, 'command.html');
  ok(['share', c.repo, '--state', c.state, '--out', other]);
  sameShell(file, other);
  expect(readFileSync(file, 'utf8')).not.toContain(c.dir);
  expect(held(other).known.map((k: { asked: string }) => k.asked).sort()).toEqual(held(file).known.map((k: { asked: string }) => k.asked).sort());

  context = await fresh();
  page = await reader(file, context);
});

test('it opens from disk as the author saw it, and says whose it is', async () => {
  await row(page, 'new()').waitFor();
  expect(await page.title()).toBe('widgets: main, reviewed by Ada');
  const card = page.locator('.card.comment', { hasText: 'Why new?' });
  await card.waitFor();
  expect(await card.textContent()).toContain('<img src=x');
  expect(await card.getByRole('button', { name: /Edit|Delete/ }).count()).toBe(0);
  for (const gone of [/^Refresh/, /^Ask/, /^Look again/]) expect(await page.getByRole('button', { name: gone }).count()).toBe(0);
  await looked(page).waitFor({ state: 'attached' });
  await shot(page, 'opened');
});

test('its lines of inquiry are walked, also through files that didn’t change', async () => {
  await press(page, page, /^Walk How it fits/);
  await page.getByText('It calls').first().waitFor();
  expect(await page.locator('svg').count()).toBeGreaterThan(0);
  await page.getByText('The only caller of').first().waitFor({ state: 'attached' });
  await row(page, 'func B()').waitFor({ state: 'attached' });
  await shot(page, 'walk');
  await press(page, page, /^a\.go/);
  await row(page, 'new()').waitFor();
});

test('a reader signs, comments and marks, and finds it there again after a reload', async () => {
  const name = page.getByRole('textbox', { name: 'Your name' }).first();
  await name.click();
  await page.keyboard.type('Rae Reader');
  await press(page, page, /^Sign with it/);
  await button(page, /^Sign with it/).waitFor({ state: 'detached' });
  await row(page, 'new()').locator('.t').click();
  await page.keyboard.press('c');
  await page.keyboard.type('Is </script> this right?');
  await page.keyboard.press('Control+Enter');
  const mine = page.locator('.card.comment', { hasText: 'this right?' });
  await mine.getByRole('button', { name: 'Edit' }).waitFor();
  expect(await mine.textContent()).toContain('Rae Reader');
  await page.reload();
  await mine.waitFor();
  expect(await page.getByRole('textbox', { name: 'Your name' }).first().inputValue()).toBe('Rae Reader');
  await shot(page, 'commented');
});

test('the copy is the same page with the reader’s words in it, and the file they were sent is as it was', async () => {
  const before = readFileSync(file, 'utf8');
  const saving = page.waitForEvent('download');
  await press(page, page, /^Save a copy/);
  const save = page.getByRole('button', { name: 'Save the copy' });
  if (await save.waitFor({ timeout: 1000 }).then(() => true, () => false)) await save.click();
  const got = await saving;
  expect(got.suggestedFilename()).toBe('widgets-main-rae-reader.raven.html');
  copy = join(c.dir, 'copy.html');
  await got.saveAs(copy);
  expect(readFileSync(file, 'utf8')).toBe(before);
  sameShell(copy, file);
  expect(readFileSync(copy, 'utf8').match(/id="raven-data"/g)).toHaveLength(1);
  const [was, now] = [held(file), held(copy)];
  expect(now).toMatchObject({ key: was.key, by: 'Ada', copied_by: 'Rae Reader', contents: was.contents });
  expect(now.review.comments.map((x: { author: string }) => x.author)).toEqual(['Ada', 'Rae Reader']);
});

test('somebody else opens the copy, sees both, and can change neither', async () => {
  const other = await fresh();
  const theirs = await reader(copy, other);
  const card = theirs.locator('.card.comment', { hasText: 'this right?' });
  await card.waitFor();
  expect(await theirs.locator('.card.comment').count()).toBe(2);
  expect(await theirs.locator('.card.comment').getByRole('button', { name: /Edit|Delete/ }).count()).toBe(0);
  await other.close();
});

test('the copy comes home', async () => {
  expect(ok(['import', copy, '--repo', c.repo, '--state', c.state])).toBe('Took in 1 new comment, from Rae Reader. Not sent yet.\n');
  expect(review(c).comments[1]).toMatchObject({ author: 'Rae Reader', body: 'Is </script> this right?', sent: false, anchor: { ...at('a.go', 4, 'a.go#A'), quote: '\tnew()' } });
  expect(ok(['import', copy, '--repo', c.repo, '--state', c.state])).toContain('Nothing new in it.');
});

test('a browser that keeps nothing says so, and asks before words are lost', async () => {
  const closed = await fresh();
  await closed.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('refused'); } }); });
  const p = await reader(file, closed);
  await row(p, 'new()').locator('.t').click();
  await p.keyboard.press('c');
  await p.keyboard.type('Only here');
  await p.keyboard.press('Control+Enter');
  await p.locator('.card.comment', { hasText: 'Only here' }).waitFor();
  await shot(p, 'unkept');
  // What it says is drawn: this is its way out.
  await button(p, /^Dismiss/).waitFor();
  const dialog = p.waitForEvent('dialog');
  const leaving = p.close({ runBeforeUnload: true });
  const d = await dialog;
  expect(d.type()).toBe('beforeunload');
  await d.dismiss();
  await leaving;
  await closed.close();
});

test('it asked for nothing, ran nothing of the review’s, and can reach nothing', async () => {
  expect(noise).toEqual([]);
  expect(asked.filter((url) => !url.startsWith('file:'))).toEqual([]);
  const tried = await page.evaluate(async () => {
    const net = await fetch('https://example.com/').then(() => 'in', () => 'refused');
    const script = document.createElement('script');
    script.textContent = 'globalThis.ran = true';
    document.head.append(script);
    return [net, 'ran' in globalThis];
  });
  expect(tried).toEqual(['refused', false]);
});
