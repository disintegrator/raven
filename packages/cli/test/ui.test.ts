/// <reference lib="dom" />
// UI smoke test on a large change: the review app, served by `serve`, driven in headless Chrome
// against gram#8377 (102 files shown, 12,000 changed lines). What the other browser tests check on
// small repositories, here where files run to a thousand lines, and how long the large ones take.
// Opt-in: needs a throwaway gram clone (RAVEN_TEST_GRAM, default /tmp/raven-scratch/gram) and
// Chrome. Screenshots go to RAVEN_TEST_SHOTS when set.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';

const GRAM = process.env.RAVEN_TEST_GRAM ?? '/tmp/raven-scratch/gram';
const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.RAVEN_TEST_SHOTS;
const skip = !existsSync(join(GRAM, '.git')) ? `no gram clone at ${GRAM}` : !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const T = 'server/internal/tailnetgateway/';

const state = mkdtempSync(join(tmpdir(), 'raven-ui-state-'));
let server: { url: string; close(): Promise<void> } | undefined;
let browser: Browser | undefined;
let page: Page;

const shot = async (name: string, p = page) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await p.screenshot({ path: join(SHOTS, `${name}.png`) });
};
/** How long something takes, said in the test's output. */
async function timed<T>(what: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await run();
  console.log(`  ${what}: ${Math.round(performance.now() - start)} ms`);
  return result;
}
/**
 * Empties the canvas kept with the review. A page puts the canvas back when it opens, so a test that
 * opens a page of its own would start among the side trips of the tests before it.
 *
 * The page the tests share saves its own canvas a moment after it changes, and one canvas is kept
 * for the review: whichever page changed last wins. So the shared page is first given the time to
 * save what the test before left it with; after that it has nothing more to say.
 */
async function clearCanvas() {
  const key = new URL(server!.url).searchParams.get('t')!;
  const post = async <R>(path: string, body: unknown) => (await fetch(new URL(path, server!.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<R>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const empty = { format: 'raven.canvas', version: 1, mode: 'outline', focus: 'home', roots: [], panes: [] };
  for (let tries = 0; tries < 5; tries++) {
    await post('/api/rpc/canvas.set', { changeSetId: id, canvas: empty });
    await new Promise((r) => setTimeout(r, 1700)); // longer than a page waits before it saves
    const kept = await post<{ roots: unknown[]; panes: unknown[] }>('/api/rpc/canvas.get', { changeSetId: id });
    if (!kept.roots.length && !kept.panes.length) return;
  }
  assert.fail('the canvas kept with the review would not stay empty');
}

const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (p: Page, name: string) => p.locator(TRIP, { has: p.locator(`[data-title]:text-is("${name}")`) });
const count = (p: Page, n: number) => p.waitForFunction((want) => document.querySelectorAll('section[data-pane]:not([data-pane="home"])').length === want, n);
const chips = (p: Page) => p.locator('[data-chip]').allTextContents();
const tally = (p: Page) => p.locator('[data-tally]').textContent();
const scrolled = (p: Page) => p.locator('[data-canvas]').evaluate((s) => [Math.round(s.scrollLeft), Math.round(s.scrollTop)]);
const atStart = (p: Page) => p.waitForFunction(() => { const s = document.querySelector('[data-canvas]')!; return s.scrollTop === 0 && s.scrollLeft === 0; });
/** Waits until the canvas has stopped gliding: the same scroll position on two reads, 200 ms apart. */
const settled = async (p: Page) => {
  for (let was = await scrolled(p), tries = 0; tries < 30; tries++) {
    await p.waitForTimeout(200);
    const now = await scrolled(p);
    if (now.join() === was.join()) return;
    was = now;
  }
};
/** The open file's code is drawn. */
const drawn = (p: Page, path: string) => p.locator(`[data-place="${path}"] [data-line]`).first().waitFor({ timeout: 60_000 });
const openFile = async (p: Page, path: string) => {
  await p.locator(`a[data-file="${path}"]`).click();
  await drawn(p, path);
};
/** A page of its own on the review, with the canvas emptied first. */
async function fresh(viewport: { width: number; height: number }): Promise<Page> {
  await clearCanvas();
  const p = await browser!.newPage({ viewport, colorScheme: 'dark' });
  p.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await p.goto(server!.url);
  await drawn(p, `${T}gateway.go`);
  return p;
}

before(async () => {
  if (skip) return;
  process.env.XDG_STATE_HOME = state;
  const { serve } = await import('../src/serve.ts');
  // GitHub stays out of the test: pull request descriptions report that they could not be fetched.
  const gh = async () => { throw new Error('GitHub is not reached from tests'); };
  // No language servers either: these tests are about the review itself, and gopls on gram takes
  // half a minute and 11 GiB. Lookups through a server are tested in lookups.test.ts.
  const { defaultSettings } = await import('@raven/core');
  const settings = defaultSettings(join(state, 'config.toml'));
  settings.lsp.enabled = false;
  server = await serve({ dir: GRAM, base: '1343e575e4', title: 'feat: host private network ingresses on a tsnet tailnet gateway', port: 0, host: '127.0.0.1', engine: { stateRoot: state, gh, settings } });
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await timed('the page, to the first file drawn (gateway.go, 972 new lines)', async () => {
    await page.goto(server!.url);
    await drawn(page, `${T}gateway.go`);
  });
});
afterEach(async (t) => {
  if (SHOTS && page && (t as unknown as { passed?: boolean }).passed === false) await shot(`failed-${t.name.slice(0, 30).replace(/\W+/g, '-')}`);
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test('opens the change with the 17-file shelf and outline order', { skip }, async () => {
  await page.getByText('0% viewed: 0 of 12,000 changed lines in 102 files').waitFor();
  await page.getByText('17 files skipped by rules (1,620 lines), not counted').waitFor();
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), `${T}gateway.go`);
  assert.equal(await page.getByTitle('Files skipped by rules').innerText(), '17');
  await shot('01-open');
});

test('find reaches gateway.go:722 from the top', { skip }, async () => {
  // Keys belong to the app only once it has focus, so they never take Paseo's own shortcuts.
  await page.locator('.raven-root').focus();
  await page.keyboard.press('/');
  const field = page.getByRole('textbox', { name: 'Find in this file' });
  await field.fill('failRegistration');
  await field.press('Enter');
  const bar = page.getByRole('search', { name: 'Find in this file' });
  await bar.getByText(/^1 of \d+$/).waitFor();
  const lines: number[] = [];
  for (let i = 0; i < 4; i++) {
    lines.push(Number(await page.locator('[data-place] [data-hit]').getAttribute('data-n')));
    await field.press('Enter');
  }
  assert.ok(lines.includes(722), `hits: ${lines.join(', ')}`);
  await field.press('Escape');
  await bar.waitFor({ state: 'detached' });
});

test('a side trip opens panes to the right without resizing the ones open', { skip }, async () => {
  await openFile(page, `${T}certificate.go`);
  const width = () => page.locator('[data-place]').evaluate((el) => el.getBoundingClientRect().width);
  const wide = await width();
  await page.locator('[data-place] [data-name="decide"]').first().click();
  const decide = trip(page, 'decide');
  await decide.locator('h3').first().waitFor();
  assert.match((await decide.locator('[data-section="Definition"] [data-where]').first().textContent())!, /certificate\.go:188/);
  await decide.locator('[data-loc$="certificate.go:471"]').click();
  const place = trip(page, 'certificate.go:471');
  await place.locator('[data-line]').first().waitFor();
  await place.locator('[data-name="apply"]').first().click();
  await count(page, 3);
  assert.deepEqual(await chips(page), ['certificate.go', 'decide', 'certificate.go:471', 'apply']);
  assert.equal(await width(), wide, 'your place keeps its width');
  assert.ok((await scrolled(page))[0]! > 0, 'the canvas scrolled to the new pane');
  await settled(page);
  await shot('02-trail');
  // Opening a place already on the trail goes there instead of opening it twice.
  await place.locator('[data-name="decide"]').first().click();
  await page.waitForFunction(() => document.querySelector('section[data-pane][data-focus] [data-title]')?.textContent === 'decide');
  assert.equal(await page.locator(TRIP).count(), 3);
  await page.keyboard.press('Escape');
  await atStart(page);
});

test('comments sit under their line and count as unsent', { skip }, async () => {
  await page.locator('[data-place] [data-line]:not([data-line="remove"])[data-n="188"]').hover();
  await page.getByRole('button', { name: 'Comment on line 188', exact: true }).click();
  const composer = page.getByRole('form', { name: 'Comment on line 188' });
  await composer.getByRole('textbox').fill('What stops a renew loop when Renew keeps failing?');
  await composer.getByRole('button', { name: 'Add comment on line 188' }).click();
  await page.locator('[data-place] [data-line-comment]').waitFor();
  assert.equal(await page.locator('[data-place] [data-line-comment] [data-comment-label]').textContent(), 'Your comment, not sent yet');
  assert.equal(await page.getByTitle('Comments not sent yet').innerText(), '1');
  await shot('03-comment');
});

test('marking viewed moves progress, and the toggle keeps your place', { skip }, async () => {
  await page.locator('[data-place] [data-file-head]').getByRole('button', { name: 'Mark file viewed' }).click();
  await page.locator('[data-place] [data-file-head]').getByRole('button', { name: 'Viewed', exact: true }).waitFor();
  await page.getByText(/^[1-9]\d*% viewed: [\d,]+ of 12,000 changed lines in 102 files$/).waitFor();
  await page.locator('.raven-root').focus();
  await page.keyboard.press('t');
  await page.getByRole('heading', { level: 2, name: 'Files' }).waitFor();
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), `${T}certificate.go`);
  // A viewed row is struck through, and keeps its layout: kind, name and counts stay on one line.
  const row = page.locator(`a[data-file="${T}certificate.go"]`);
  assert.equal(await row.getByText('certificate.go', { exact: true }).evaluate((e) => getComputedStyle(e).textDecorationLine), 'line-through');
  assert.ok(await row.evaluate((e) => e.getBoundingClientRect().height < 26), 'one line');
  await page.keyboard.press('t');
  await page.getByRole('heading', { level: 2, name: 'Outline' }).waitFor();
});

test('the rules sheet lists rules and every skipped file with its reason', { skip }, async () => {
  await page.locator('.raven-root').focus();
  await page.keyboard.press('r');
  const sheet = page.getByRole('dialog', { name: 'Rules for generated files' });
  await sheet.waitFor();
  await sheet.getByText('Code generated by sqlc', { exact: false }).first().waitFor();
  const text = await sheet.innerText();
  assert.match(text, /server\/gen\/\*\*/);
  assert.match(text, /File header: "Code generated by sqlc\. DO NOT EDIT\."/);
  await shot('04-rules');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
});

test('existing lines name the pull request that last changed them, removed code included', { skip }, async () => {
  const A = 'server/internal/netingress/attestation.go';
  await openFile(page, A);
  const place = page.locator(`[data-place="${A}"]`);
  await place.locator('[data-origin]').first().waitFor({ timeout: 30_000 });
  assert.match(await place.locator('[data-origin]').first().innerText(), /^These removed lines were added in #5922 \(\d+ lines, .+: add private ingress request boundary\) and #5923 \(\d+ lines?\)\.$/);
  assert.ok((await place.locator('[data-lane][data-sha]').count()) > 50, 'unchanged and removed lines carry their commit');
  await shot('06-line-history');

  // A declaration's history opens as a pane, newest first, down to the change that created it.
  await page.getByRole('button', { name: 'History of NewAttestationVerifier' }).click();
  const history = trip(page, 'NewAttestationVerifier history');
  await history.getByRole('heading', { name: 'Changes, newest first' }).waitFor({ timeout: 30_000 });
  const entries = await history.locator('[data-entry]').evaluateAll((els) => els.map((e) => (e.firstElementChild as HTMLElement).innerText.replace(/\s+/g, ' ')));
  assert.ok(entries.length >= 2 && /^#5922 .*created/.test(entries.at(-1)!), entries.join(' | '));

  // The commit pane: subject, author and files from git; the pull request from GitHub, here unreachable.
  // It is a second trip from your place, so it starts a new line of inquiry on the lane below the history.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('[data-canvas]')!.scrollLeft === 0);
  await place.locator('[data-origin]').first().getByRole('button', { name: '#5922', exact: true }).click();
  const commit = trip(page, '#5922');
  await commit.locator('[data-subject]').waitFor();
  assert.equal(await commit.locator('[data-subject]').innerText(), 'feat: add private ingress request boundary');
  assert.match(await commit.locator('[data-author]').innerText(), /^Written by .+/);
  await commit.getByText(/^Could not fetch it/).waitFor();
  assert.deepEqual(await chips(page), ['attestation.go', '#5922']);
  // certificate.go was explored earlier, so attestation.go opened as a second tree beside it.
  assert.equal(await tally(page), '3 lines of inquiry in 2 files');
  const top = (name: string) => trip(page, name).evaluate((e) => (e.parentElement as HTMLElement).offsetTop);
  assert.ok((await top('#5922')) > (await top('NewAttestationVerifier history')), 'the commit is on a lane below the history');
  await page.keyboard.press('Escape');
});

test('the largest files: shown whole with their history, and a skipped one of 8,787 lines peeked at', { skip }, async () => {
  const p = await fresh({ width: 1600, height: 1000 });
  try {
    // gateway.go is new: whole, it is its diff.
    const G = `${T}gateway.go`;
    await timed('gateway.go shown whole', async () => {
      await p.locator(`[data-place="${G}"]`).getByRole('radiogroup', { name: 'How much of the file is shown' }).getByRole('radio', { name: 'File' }).click();
      await p.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'file');
      await drawn(p, G);
    });
    // A file the change rewrites, whole, with the history of its lines.
    const C = 'server/internal/netingress/attestation.go';
    const rows = await timed('attestation.go opened whole, to its history drawn', async () => {
      await openFile(p, C);
      await p.locator(`[data-place="${C}"] [data-origin]`).first().waitFor({ timeout: 60_000 });
      return p.locator(`[data-place="${C}"] [data-line]`).count();
    });
    console.log(`  (attestation.go whole: ${rows} rows)`);
    await timed('line history turned off on it', async () => {
      await p.getByRole('button', { name: 'Line history' }).click();
      await p.locator(`[data-place="${C}"] [data-origin]`).first().waitFor({ state: 'detached', timeout: 60_000 });
    });
    await p.getByRole('button', { name: 'Line history' }).click();
    // The largest file the rules skip that a reader might open: generated queries, 8,787 lines.
    const Q = 'server/internal/testenv/testrepo/queries.sql.go';
    await p.getByRole('button', { name: /Skipped by rules/ }).click();
    const peek = trip(p, 'queries.sql.go');
    await timed('queries.sql.go (8,787 lines) peeked at in a side trip', async () => {
      await p.getByRole('button', { name: `Peek at ${Q}` }).click();
      await peek.locator('[data-line]').first().waitFor({ timeout: 60_000 });
    });
    await shot('10-peek', p);
  } finally {
    await p.close();
  }
});

