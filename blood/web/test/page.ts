// The page in Chrome, on the real `raven host`:
//   bun test ./blood/web/test/page.ts --timeout 15000
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Browser, Frame, Page } from 'playwright-core';
import { checkout, chrome, launch, raven } from './open.ts';

const shots = process.env.RAVEN_TEST_SHOTS; // a folder to look at afterwards
let c: ReturnType<typeof checkout>;
let s: Awaited<ReturnType<typeof launch>>;
let browser: Browser;
let page: Page;
let f: Frame;
const noise: string[] = [];

beforeAll(async () => {
  c = checkout();
  s = await launch(c.repo, c.state);
  browser = await chrome();
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => noise.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') noise.push(m.text()); });
  await load();
}, 30_000);
afterAll(async () => {
  await browser?.close();
  await s?.stop();
  c?.done();
});

async function load() {
  await page.goto(s.url);
  f = page.frames()[1]!;
  await button(/^Refresh/).waitFor();
}
/** A control Blood drew. Pressed with the mouse where Blood drew it, not through its element. */
const button = (name: RegExp) => f.getByRole('button', { name });
async function press(name: RegExp) {
  const box = (await button(name).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
const row = (text: string) => f.locator('.row', { hasText: text });
const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
/** What an agent's tools say, over a host of their own. */
async function agent(...commands: object[]): Promise<any[]> {
  const child = spawn(raven, ['host', '--agent', '--repo', c.repo, '--state', c.state], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  [{ type: 'open' }, ...commands].forEach((command, i) => child.stdin.write(`${JSON.stringify({ id: i + 1, command })}\n`));
  child.stdin.end();
  await new Promise((ok) => child.once('exit', ok));
  return out.trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.id);
}

test('opens on the first file, with only its text read, and Git’s own rows', async () => {
  await row('row 10: the quick brown fox jumps').waitFor();
  const said = await f.locator('.row').allTextContents();
  expect(said).toHaveLength(16);
  expect(said[3]).toBe('10−row 10: the quick brown fox');
  expect(await f.locator('#access button').count()).toBeGreaterThan(8);
  await shot('diff');
});

test('the whole of a long file, and back at the same line', async () => {
  await page.keyboard.press('n');
  await page.keyboard.press('n');
  await page.keyboard.press('f');
  await row('row 4000: the quick').waitFor({ state: 'attached' });
  expect(await f.locator('.row').count()).toBe(4002);
  const chosen = f.locator('.row.chosen');
  expect(await chosen.textContent()).toContain('row 3001');
  const box = (await chosen.boundingBox())!;
  expect(box.y).toBeGreaterThan(80);
  expect(box.y).toBeLessThan(760);
  await press(/^Diff only/);
  await f.waitForFunction(() => document.querySelectorAll('.row').length === 16);
});

test('text is text, wraps, and can be selected', async () => {
  await press(/page\.html/);
  await row('owned').waitFor();
  expect(await page.title()).toBe('Raven');
  const long = (await row('long long').boundingBox())!;
  expect(long.height).toBeGreaterThan(20);
  expect(await f.evaluate(() => document.getElementById('pane')!.scrollWidth <= document.getElementById('pane')!.clientWidth)).toBe(true);
  await row('漢字').locator('.t').dblclick({ position: { x: 75, y: 10 } });
  expect(await f.evaluate(() => getSelection()!.toString().trim())).toBe('name');
  await button(/^Look up name/).waitFor();
  await page.mouse.click(5, 400);
});

test('a file’s declarations are units of their own', async () => {
  await press(/greet\.go/);
  await f.locator('.unit').first().waitFor();
  expect(await f.locator('.unit h2').allTextContents()).toEqual(['Hello', 'Shout']);
  await f.locator('.unit button').first().click();
  await button(/^Hello, viewed/).waitFor();
  await shot('units');
  await page.keyboard.press('v');
  await button(/greet\.go, modified, viewed/).waitFor();
});

test('a comment and a question under their lines, by key and by mouse, kept over a reload', async () => {
  await row('"Hello, "').locator('.t').click();
  await page.keyboard.press('c');
  await page.keyboard.type('Why change jkv <b>?');
  await page.keyboard.press('Control+Enter');
  await f.locator('.card.comment', { hasText: 'Not sent' }).waitFor();
  expect(await f.locator('.card.comment .body').textContent()).toBe('Why change jkv <b>?');
  await row('func Shout').locator('.n').first().click();
  await row('Hello(name) + "!!"').click({ modifiers: ['Shift'] });
  await press(/^Ask/);
  await page.keyboard.type('Who calls this?');
  await f.getByRole('button', { name: 'Add question' }).click();
  await f.locator('.card.question', { hasText: 'lines 12–13' }).waitFor();
  await shot('comments');
  await load();
  await f.locator('.card.question').waitFor(); // the same file, too
  await f.locator('.card.comment').getByRole('button', { name: 'Edit' }).click();
  await f.locator('textarea').fill('Why change the greeting?');
  await f.getByRole('button', { name: 'Save' }).click();
  await f.locator('.card.comment', { hasText: 'Why change the greeting?' }).waitFor();
});

test('names are looked up, and a place is gone to', async () => {
  await row('return Hello(name)').first().locator('.t').click({ position: { x: 95, y: 10 } });
  await button(/^Look up/).waitFor();
  await page.keyboard.press('u');
  await button(/^greet\/greet\.go, line 4/).waitFor();
  await shot('places');
  await press(/^greet\/greet\.go, line 4/);
  await f.locator('.row.chosen', { hasText: 'func Hello' }).waitFor();
  await page.keyboard.press('Escape');
  await button(/^Close/).waitFor({ state: 'detached' });
});

test('sending shows the text, needs it exported, and says so before anything is marked', async () => {
  await page.keyboard.press('s');
  await f.getByRole('heading', { name: 'Your review' }).waitFor();
  expect(await f.getByRole('button', { name: 'Prepare approval' }).isDisabled()).toBe(true);
  await shot('review');
  await f.getByRole('button', { name: 'Prepare comments' }).click();
  const text = (await f.locator('.text pre').textContent())!;
  expect(text).toContain('Why change the greeting?');
  expect(text).not.toContain('Who calls this?');
  const sent = f.getByRole('button', { name: /^I delivered it/ });
  expect(await sent.isDisabled()).toBe(true);
  await f.getByRole('button', { name: 'Copy' }).click();
  await f.getByText('Copied').waitFor();
  await shot('prepared');
  const saving = page.waitForEvent('download');
  await f.getByRole('button', { name: 'Save as a file' }).click();
  expect(await Bun.file((await (await saving).path())!).text()).toBe(text);
  await sent.click();
  await f.locator('.card.comment', { hasText: 'Sent' }).waitFor();
  await f.locator('.card.question', { hasText: 'Not sent' }).waitFor();
});

test('a question is sent, and the agent’s answer arrives by itself', async () => {
  await f.getByRole('button', { name: 'Prepare questions' }).click();
  await f.getByRole('button', { name: 'Copy' }).click();
  await f.getByRole('button', { name: /^I delivered it/ }).click();
  await f.locator('.card.question', { hasText: 'Waiting for an answer' }).waitFor();
  const [opened] = await agent();
  const question = opened.answer.review.questions[0].id;
  const [, reply] = await agent({ type: 'reply', question, body: 'Only `main` <i>.' });
  expect(reply.type).toBe('answer');
  await f.locator('.reply', { hasText: 'Only `main` <i>.' }).waitFor();
  await page.keyboard.press('Escape'); // the notice
  await page.keyboard.press('Escape'); // the review
});

test('what was viewed and changed since says so after a refresh, and what is being written stays', async () => {
  await row('func Shout').locator('.t').click();
  await page.keyboard.press('c');
  await page.keyboard.type('Half a thought');
  c.put('greet/greet.go', c.greet('Good day', '!'));
  await press(/^Refresh/);
  await button(/greet\.go, modified, changed since/).waitFor();
  await row('"Good day, "').waitFor();
  expect(await f.locator('textarea').inputValue()).toBe('Half a thought');
  expect(await f.locator('.unit', { hasText: 'Hello' }).textContent()).toContain('changed since you viewed it');
  await button(/^Shout, viewed/).waitFor();
  await shot('changed');
  const asked = page.waitForEvent('dialog');
  const reload = page.reload({ timeout: 500 }).catch(() => {}); // it stays, as the answer is no
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await reload;
  expect(await f.locator('textarea').inputValue()).toBe('Half a thought');
  await f.getByRole('button', { name: 'Discard' }).click();
});

test('a draft on lines that changed is not saved until it is put on others, and an approval grows old', async () => {
  await row('"Good day, "').locator('.t').click();
  await page.keyboard.press('a');
  await page.keyboard.type('Why this one?');
  c.put('greet/greet.go', c.greet('Howdy', '!'));
  await press(/^Refresh/);
  await row('"Howdy, "').waitFor();
  await f.getByRole('button', { name: 'Add question' }).click();
  const draft = f.locator('.draft');
  await draft.getByText('have changed, so it wasn’t saved').waitFor();
  expect(await draft.locator('textarea').inputValue()).toBe('Why this one?');
  expect(await draft.locator('.quote').textContent()).toContain('Good day');
  await shot('lost');
  await row('"Howdy, "').locator('.n').last().click();
  await draft.getByRole('button', { name: 'Put it on the chosen lines' }).click();
  await f.getByRole('button', { name: 'Add question' }).click();
  const saved = f.locator('.card.question', { hasText: 'Why this one?' });
  await saved.getByText('Not sent').waitFor();
  const [opened] = await agent({ type: 'read_file' }); // an agent sees no draft
  expect(JSON.stringify(opened)).not.toContain('Why this one?');
  await saved.getByRole('button', { name: 'Delete' }).click();
  await saved.waitFor({ state: 'detached' });

  await page.keyboard.press('s');
  await f.getByRole('button', { name: 'Prepare approval' }).click();
  await f.getByRole('heading', { name: 'Approval, ready to send' }).waitFor();
  c.put('greet/greet.go', c.greet('Good day', '!'));
  await f.getByRole('heading', { name: 'An old approval' }).waitFor();
  expect(await f.getByRole('button', { name: 'Copy' }).isDisabled()).toBe(true);
  await shot('old-approval');
  await f.getByRole('button', { name: 'Back, nothing sent' }).click();
  expect(await f.getByRole('button', { name: 'Prepare approval' }).isDisabled()).toBe(true);
  await press(/^Read again/);
  await f.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Prepare approval' && !b.disabled));
  await page.keyboard.press('Escape');
});

test('an edit is noticed, and read when the reviewer says so', async () => {
  c.put('greet/new.go', 'package greet\n');
  await button(/^Read again/).waitFor();
  expect(await button(/new\.go/).count()).toBe(0);
  await press(/^Read again/);
  await button(/new\.go, added/).waitFor();
  await button(/^Read again/).waitFor({ state: 'detached' });
});

test('an agent points somewhere', async () => {
  const [opened] = await agent();
  await agent({ type: 'go_to', snapshot_id: opened.answer.change.snapshot_id, place: { path: 'docs/moved.md', side: 'head', line: 4, column: 0 } });
  await f.locator('.row.chosen', { hasText: 'Two' }).waitFor();
});

test('files without text can still be marked and written about', async () => {
  await press(/logo\.png/);
  await f.getByText('A binary file').waitFor();
  await page.keyboard.press('v');
  await button(/logo\.png, added, viewed/).waitFor();
  await page.keyboard.press('c');
  await page.keyboard.type('Which logo?');
  await page.keyboard.press('Control+Enter');
  await f.locator('.card.comment', { hasText: 'Which logo?' }).waitFor();
});

test('the filter, and a pane of 390 points', async () => {
  const filter = f.getByRole('textbox', { name: 'Filter files' });
  await filter.click();
  await page.keyboard.type('greet');
  await button(/moved\.md/).waitFor({ state: 'detached' });
  expect(await button(/^greet\//).count()).toBe(3);
  await filter.fill('');
  await button(/moved\.md/).waitFor();
  await page.setViewportSize({ width: 390, height: 760 });
  await button(/^Files/).waitFor();
  await page.waitForTimeout(200);
  await shot('narrow');
  for (const b of await f.locator('#access button').all()) {
    const box = (await b.boundingBox())!;
    expect(box.x >= 0 && box.x + box.width <= 390).toBe(true);
  }
  await press(/^Files/);
  await press(/greet\.go/);
  await row('"Good day, "').waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('only this page gets in, and it can reach nothing', async () => {
  const url = new URL(s.url);
  const status = (path: string, headers: Record<string, string> = {}) => fetch(new URL(path, url), { headers }).then((r) => r.status);
  expect(await status('/')).toBe(404);
  expect(await status(`${url.pathname}ws`, { connection: 'upgrade', upgrade: 'websocket', origin: 'http://evil.test' })).toBe(403);
  const other = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: evil.test', s.url]).toString();
  expect(other).toBe('403');
  expect((await fetch(s.url)).headers.get('access-control-allow-origin')).toBeNull();
  const tried = await f.evaluate(async (to) => {
    const net = await fetch(to).then(() => 'in', () => 'refused');
    // Later, on the page's own terms: what a debugger runs is let through.
    const code = await new Promise((ok) => setTimeout(() => { try { new Function('return 1')(); ok('in'); } catch { ok('refused'); } }));
    let up = 'in';
    try { void parent.document.title; } catch { up = 'refused'; }
    return [net, code, up, origin];
  }, s.url);
  expect(tried).toEqual(['refused', 'refused', 'refused', 'null']);
  noise.length = 0; // it said so in the console
});

test('nothing went wrong unseen, and no host is left', async () => {
  expect(noise).toEqual([]);
  const child = () => { try { return execFileSync('pgrep', ['-P', String(s.child.pid)]).toString().trim(); } catch { return ''; } };
  expect(child()).not.toBe('');
  const host = child();
  await s.stop();
  expect(() => process.kill(Number(host), 0)).toThrow();
  await f.getByText('Raven stopped').waitFor();
});
