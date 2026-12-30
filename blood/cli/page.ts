// The page in Chrome, as the built program serves it, with the command that waits for its answer.
//   bun blood/web/build.ts && bun blood/cli/build.ts && bun test ./blood/cli/page.ts
// RAVEN_TEST_CHROME names another Chrome than /usr/bin/google-chrome.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type Browser, chromium, type Frame, type Page } from 'playwright-core';
import { type Command, commandLine, until, type World, world } from './world.ts';

setDefaultTimeout(60_000);
let browser: Browser;
let w: World;
let page: Page;
let f: Frame;
let noise: string[];
beforeAll(async () => { browser = await chromium.launch({ executablePath: process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome' }); });
afterAll(() => browser?.close());
beforeEach(() => { w = world(); noise = []; });
afterEach(async () => {
  await page?.close();
  await w.done();
  expect(noise).toEqual([]);
});

async function show(link: string) {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => noise.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') noise.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(link);
  await ready();
}
async function ready() {
  f = await until(() => page.frames().find((x) => x.url().endsWith('/page')), 'the frame');
  await f.locator('.row', { hasText: 'return "new"' }).waitFor();
}
const button = (name: RegExp | string) => f.getByRole('button', { name }).first();
/** One that Blood drew: pressed where it is drawn, not through its element. */
async function press(name: RegExp) {
  const box = (await button(name).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
/** Writes a comment by its keys, as a reviewer does. */
async function comment(text: string) {
  await f.locator('.row', { hasText: 'return "new"' }).locator('.t').click();
  await page.keyboard.press('c');
  await page.keyboard.type(text);
  await page.keyboard.press('Control+Enter');
  await f.locator('.card.comment', { hasText: text }).waitFor();
}
async function send(what: RegExp) {
  if (!(await button(what).isVisible())) await page.keyboard.press('s');
  await button(what).click();
  await f.getByRole('button', { name: 'Send', exact: true }).click();
}
const start = async (...args: string[]): Promise<Command> => { const c = w.start(['review', ...args]); await c.waiting(); return c; };

test('a comment written in the page is what the command prints', async () => {
  const c = await start('--title', '</title><script>document.title="owned"</script>', '--json');
  await show(await c.link());
  expect(await page.title()).toBe('</title><script>document.title="owned"</script> · Raven');
  // Said by the canvas; its button is an element.
  await until(async () => (await f.getByRole('button', { name: /^Review/ }).count()) === 2, 'the page says that a command waits');
  await comment('Why not <b>newer</b>?');
  await send(/^(Prepare|Send) comments/);
  const said = JSON.parse((await c.ended()).out);
  expect(said).toMatchObject({ decision: 'commented', comments: [{ path: 'a.go', line: 4, side: 'head', body: 'Why not <b>newer</b>?' }] });
  expect(said.message).toContain('Why not <b>newer</b>?');
  // It stays, says that it went, and has it still when it is loaded again.
  await page.reload();
  await ready();
  await f.locator('.card.comment', { hasText: 'newer' }).waitFor();
  expect(await f.locator('.card.comment', { hasText: 'newer' }).textContent()).not.toContain('Not sent');
});

test('approved with nobody waiting, taken back, given again, and there for the next command', async () => {
  await show((await w.run('review', '--no-wait')).out.trim());
  await send(/Prepare approval|^Approve/);
  await button('Take it back').click();
  await until(async () => !(await button('Take it back').isVisible()), 'it is taken back');
  expect((await w.run('review', '--wait', '0.02')).code).toBe(3);
  await send(/Prepare approval|^Approve/);
  await button('Take it back').waitFor();
  expect(JSON.parse((await w.run('review', '--json')).out)).toMatchObject({ decision: 'approved', comments: [] });
});

test('a reviewer’s choice overrides the agent’s view even on an immediate reload', async () => {
  await show((await w.run('review', '--no-wait')).out.trim());
  const view = (name: string) => f.locator('.panel.focused').getByRole('button', { name, exact: true, pressed: true });
  const input = [{ type: 'open' }, { type: 'show_as', view: 'file' }]
    .map((command, i) => JSON.stringify({ id: i + 1, command }) + '\n').join('');
  const replies = execFileSync(w.raven, ['host', '--agent'], { cwd: w.repo, env: w.env, input, encoding: 'utf8', timeout: 5000 });
  expect(replies).not.toContain('"type":"failed"');
  await view('File').waitFor();
  await f.locator('.panel.focused').getByRole('button', { name: 'Diff', exact: true }).click();
  await view('Diff').waitFor();
  // The server, rather than the development bridge, must carry this choice to the next tab.
  await page.reload();
  await ready();
  await view('Diff').waitFor();
});

test('the page has no origin, and reaches nothing but its review', async () => {
  const c = await start();
  await show(await c.link());
  const origin = new URL(await c.link()).origin;
  expect(await f.evaluate(() => globalThis.origin)).toBe('null');
  noise.length = 0;
  const tried = await f.evaluate(async (at) => {
    const t: Record<string, unknown> = {};
    t.fetch = await fetch(at).then(() => 'reached', () => 'no');
    t.socket = await new Promise((done) => { try { const s = new WebSocket(at.replace('http', 'ws')); s.onopen = () => done('reached'); s.onerror = () => done('no'); } catch { done('no'); } });
    try { t.parent = parent.document.title; } catch { t.parent = 'no'; }
    try { t.storage = localStorage.length; } catch { t.storage = 'no'; }
    const image = new Image();
    t.image = await new Promise((done) => { image.onload = () => done('reached'); image.onerror = () => done('no'); image.src = `${at}/x.png`; });
    return t;
  }, origin);
  expect(tried).toEqual({ fetch: 'no', socket: 'no', parent: 'no', storage: 'no', image: 'no' });
  noise.length = 0; // Chrome says each of those.
});

test('another site can neither frame it nor talk to it', async () => {
  const c = await start();
  const link = await c.link();
  using evil = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('<!doctype html><title>evil</title><iframe></iframe>', { headers: { 'content-type': 'text/html' } }) });
  page = await browser.newPage();
  await page.goto(`http://localhost:${evil.port}/`);
  const got = await page.evaluate(async (at) => {
    const socket = await new Promise((done) => { const s = new WebSocket(`${at.replace('http', 'ws')}ws`); s.onopen = () => done('open'); s.onclose = () => done('closed'); });
    const read = await fetch(at).then((r) => r.text(), () => 'no');
    const frame = document.querySelector('iframe')!;
    await new Promise((done) => { frame.onload = done; frame.src = at; });
    return { socket, read };
  }, link);
  expect(got).toEqual({ socket: 'closed', read: 'no' });
  expect(page.frames().some((x) => x.url() === link)).toBe(false);
});

test('when the server goes the page says so, keeps what was being written, and can be loaded again', async () => {
  await show((await w.run('review', '--no-wait')).out.trim());
  await comment('Kept in the review');
  await f.locator('.row', { hasText: 'package a' }).locator('.t').click();
  await page.keyboard.press('c');
  await page.keyboard.type('Half a thought');
  await w.run('background', 'stop');
  await f.getByText(/Raven stopped/).first().waitFor();
  expect(await f.locator('textarea').first().inputValue()).toBe('Half a thought');
  // A new link has what was kept.
  await page.close();
  await show((await w.run('review', '--no-wait')).out.trim());
  await f.locator('.card.comment', { hasText: 'Kept in the review' }).waitFor();
});

test('when only the review’s process goes, the page can be loaded again and has the review back', async () => {
  const link = (await w.run('review', '--no-wait')).out.trim();
  await show(link);
  await comment('Written before');
  const before = w.processes().find((p) => commandLine(p).endsWith(' background review'))!;
  process.kill(before, 'SIGKILL');
  const again = f.getByRole('button', { name: 'Load again' });
  await again.waitFor();
  await f.getByText(/The review’s process ended|The review's process ended/).first().waitFor();
  await Promise.all([page.waitForEvent('load'), again.click()]);
  await ready();
  expect(page.url()).toBe(link);
  await f.locator('.card.comment', { hasText: 'Written before' }).waitFor();
  // It is a live review, and not only a picture of one.
  await comment('Written after');
  expect(w.processes().filter((p) => commandLine(p).endsWith(' background review')).filter((p) => p !== before).length).toBe(1);
  await send(/^(Prepare|Send) comments/);
  const r = await w.run('review', '--json');
  expect(JSON.parse(r.out).comments.map((x: { body: string }) => x.body)).toEqual(['Written before', 'Written after']);
});

test('a second tab takes the review over, and the first says so', async () => {
  const link = (await w.run('review', '--no-wait')).out.trim();
  await show(link);
  const first = page;
  const old = f;
  await show(link);
  await old.getByText(/opened in another tab/).first().waitFor();
  await comment('From the second');
  await first.close();
});

test('share gives a file that opens by itself', async () => {
  await show((await w.run('review', '--no-wait')).out.trim());
  await comment('For somebody else');
  await page.keyboard.press('Escape');
  await press(/^Share/);
  const [file] = await Promise.all([page.waitForEvent('download'), f.getByRole('button', { name: /save|file/i }).last().click()]);
  const path = await file.path();
  const html = readFileSync(path, 'utf8');
  expect(html).toContain('For somebody else');
  expect(html).not.toContain(w.dir);
});
