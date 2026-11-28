/// <reference lib="dom" />
// Walking a line of inquiry (decision 0014, point 5), in a real browser on the page the real server
// gives: its stops laid out as one line of panes, the first in a file of the change made your place,
// each note shown in the pane on its place, and Previous stop and Next stop going along them, on the
// small repository of notes.test.ts. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { defaultSettings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-walk-'));
const offline = async () => { throw new Error('offline'); };
const TITLE = 'Count by the thousand';

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

// As in notes.test.ts: calc.go, 240 small functions one a line from line 3, every twelfth rewritten;
// note.go is new; go.mod is not part of the change.
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: 240 }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;

type Rpc = <T>(method: string, input?: Record<string, unknown>) => Promise<T>;
async function open(): Promise<{ page: Page; rpc: Rpc }> {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false) });
  repo.git('branch', 'base');
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: offline } });
  servers.push(served);
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T,>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator('[data-place="calc.go"] [data-line]').first().waitFor();
  return { page, rpc: (method, input = {}) => post(`/api/rpc/${method}`, { changeSetId: id, ...input }) };
}

const INQUIRY = {
  title: 'How the hundredth is counted', summary: 'It is counted by `f100`, which the change left alone.', author: 'An agent',
  stops: [
    { path: 'calc.go', line: 102, body: '`f100` returns its own number.' },
    { path: 'note.go', body: 'A new file: it only calls `f001`.' },
    { path: 'go.mod', line: 1, body: 'The module all of it is in.' },
  ],
};
const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (page: Page, name: string) => page.locator(TRIP, { has: page.locator(`[data-title]:text-is("${name}")`) });
/** Every side trip: its name and where it hangs from. */
const trips = (page: Page) => page.locator(TRIP).evaluateAll((els) => els.map((e) => [e.querySelector('[data-title]')!.textContent, e.querySelector('[data-from]')!.textContent]));
/** The notes in a pane: what each one's heading says, who wrote it, and its words. */
const notesIn = (pane: ReturnType<Page['locator']>) =>
  pane.locator('[data-note]').evaluateAll((els) => els.map((e) => [e.querySelector('[data-note-heading]')!.textContent, e.querySelector('[data-note-author]')!.textContent, e.querySelector('[data-prose]')!.textContent]));
/** The pane in focus: a side trip's name, or "your place". */
const focused = (page: Page) => page.evaluate(() => document.querySelector('section[data-pane][data-focus] [data-title]')?.textContent ?? (document.querySelector('[data-place][data-focus]') ? 'your place' : 'nothing'));
const focusOn = (page: Page, name: string) => page.waitForFunction((want) => (document.querySelector('section[data-pane][data-focus] [data-title]')?.textContent ?? (document.querySelector('[data-place][data-focus]') ? 'your place' : '')) === want, name);

test('a line of inquiry is walked as a line of panes, its notes in them, from stop to stop', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('notes.put', INQUIRY);
  await page.locator('[data-inquiry]').waitFor();

  // Walked: the first stop is in a file of the change, which is your place; the others are a line of panes from it.
  await page.locator('[data-inquiry]').click();
  await page.waitForFunction(() => document.querySelectorAll('section[data-pane]:not([data-pane="home"]) [data-note]').length === 2);
  assert.deepEqual(await trips(page), [['note.go:1', 'from calc.go'], ['go.mod:1', 'from note.go:1']]);
  assert.equal(new URL(page.url()).searchParams.get('file'), 'calc.go');
  assert.ok(new URL(page.url()).searchParams.get('inquiry'));
  assert.equal(await focused(page), 'your place');
  const home = page.locator('[data-place="calc.go"]');
  assert.deepEqual(await notesIn(home), [['How the hundredth is counted, 1 of 3: line 102', 'An agent', 'f100 returns its own number.']]);
  // The line it is about is shown, and glows.
  assert.equal(await home.locator('[data-note]').evaluate((e) => (e.previousElementSibling as HTMLElement).dataset.n), '102');
  // About a file as a whole: above its code, between the file's heading and its code.
  assert.deepEqual(await notesIn(trip(page, 'note.go:1')), [['How the hundredth is counted, 2 of 3: this file', 'An agent', 'A new file: it only calls f001.']]);
  assert.equal(await trip(page, 'note.go:1').locator('[data-note]').evaluate((e) => e.previousElementSibling!.hasAttribute('data-file-head')), true);
  // About a file the change left alone: under its line, in the pane on it.
  assert.deepEqual(await notesIn(trip(page, 'go.mod:1')), [['How the hundredth is counted, 3 of 3: line 1', 'An agent', 'The module all of it is in.']]);
  assert.equal(await trip(page, 'go.mod:1').locator('[data-note]').evaluate((e) => (e.previousElementSibling as HTMLElement).dataset.n), '1');

  // From stop to stop: each note leads to the next and the one before, and the pane on it takes the focus.
  assert.deepEqual(await home.locator('[data-note]').getByRole('button').allTextContents(), ['Remove', 'Next stop']);
  await home.getByRole('button', { name: 'Next stop, 2 of 3 of How the hundredth is counted' }).click();
  await focusOn(page, 'note.go:1');
  assert.deepEqual(await trip(page, 'note.go:1').locator('[data-note]').getByRole('button').allTextContents(), ['Remove', 'Previous stop', 'Next stop']);
  await trip(page, 'note.go:1').getByRole('button', { name: 'Next stop, 3 of 3 of How the hundredth is counted' }).click();
  await focusOn(page, 'go.mod:1');
  await trip(page, 'go.mod:1').getByRole('button', { name: 'Previous stop, 2 of 3 of How the hundredth is counted' }).click();
  await focusOn(page, 'note.go:1');
  // From the outline's list of stops: the first is your place.
  await page.locator('[data-walked] ol').getByRole('button', { name: 'calc.go:102' }).click();
  await focusOn(page, 'your place');
  // Walked again, nothing opens twice.
  await page.locator('[data-inquiry]').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator(TRIP).count(), 2);

  // Written again by the agent: the panes that are open say nothing that is no longer said.
  await rpc('notes.put', { ...INQUIRY, stops: [{ path: 'calc.go', line: 14, endLine: 15, body: 'The first of the twelfths.' }] });
  await page.waitForFunction(() => document.querySelector('[data-place] [data-note-heading]')?.textContent === 'How the hundredth is counted, 1 of 1: lines 14 to 15');
  assert.equal(await page.locator(`${TRIP} [data-note]`).count(), 0);
  await page.close();
});

test('a walk that starts outside the change starts from your place; one that starts in another file of it moves your place there', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('notes.put', { title: 'Where the module is', author: 'An agent', stops: [{ path: 'go.mod', line: 1, body: 'Its name.' }, { path: 'calc.go', line: 14, body: 'A twelfth.' }] });
  await page.locator('[data-inquiry]').waitFor();
  await page.locator('[data-inquiry]').click();
  await focusOn(page, 'go.mod:1');
  assert.deepEqual(await trips(page), [['go.mod:1', 'from calc.go'], ['calc.go:14', 'from go.mod:1']]);
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), 'calc.go');
  // A place in a file of the change shows its note too.
  assert.deepEqual(await notesIn(trip(page, 'calc.go:14')), [['Where the module is, 2 of 2: line 14', 'An agent', 'A twelfth.']]);

  await rpc('notes.put', { title: 'What is new', author: 'An agent', stops: [{ path: 'note.go', line: 4, body: 'It calls the first.' }, { path: 'calc.go', line: 3, body: 'The first.' }] });
  await page.waitForFunction(() => document.querySelectorAll('[data-inquiry]').length === 2);
  await page.getByRole('button', { name: 'What is new, 2 stops' }).click();
  await page.locator('[data-place="note.go"] [data-note]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('file'), 'note.go');
  await focusOn(page, 'your place');
  assert.deepEqual(await trips(page).then((t) => t.filter(([name]) => name === 'calc.go:3')), [['calc.go:3', 'from note.go']]);
  await page.close();
});

test('Escape in a comment being written, or in find, is theirs alone: the canvas stays where it is', { skip }, async () => {
  const { page } = await open();
  await page.locator('[data-place] [data-name="f012"]').first().click();
  await trip(page, 'f012').locator('h3').first().waitFor();
  await focusOn(page, 'f012');

  // A comment begun in your place, while a side trip has the focus on the canvas.
  await page.keyboard.press('h');
  await focusOn(page, 'your place');
  await page.locator('[data-place] [data-line="add"][data-n="14"]').hover();
  await page.getByRole('button', { name: 'Comment on line 14', exact: true }).click();
  const composer = page.getByRole('form', { name: 'Comment on line 14' });
  await page.locator('.raven-root').focus();
  await page.keyboard.press('l');
  await focusOn(page, 'f012');
  await composer.getByRole('textbox').focus();
  await page.keyboard.press('Escape');
  await composer.waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'f012', 'Escape let the comment go, and did not go back to your place');

  // Find, likewise.
  await page.keyboard.press('/');
  const find = page.getByRole('search', { name: 'Find in this file' });
  await find.waitFor();
  await page.keyboard.press('Escape');
  await find.waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'f012');
  // Outside them, Escape is the canvas's: back to your place.
  await page.keyboard.press('Escape');
  await focusOn(page, 'your place');

  // The header's Find opens find in your place, and goes back into its field once it is open.
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await find.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Find in this file');
  await page.locator('.raven-root').focus();
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Find in this file');
  await page.close();
});
