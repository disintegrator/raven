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
const said = (p: Page, text: string | RegExp) => p.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();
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
async function fresh(viewport: { width: number; height: number }, theme = ''): Promise<Page> {
  await clearCanvas();
  const p = await browser!.newPage({ viewport, colorScheme: 'dark' });
  p.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await p.goto(`${server!.url}${theme}`);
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

test('the outline stays pinned while panes scroll, folds to a rail, and floats on a narrow panel', { skip }, async () => {
  // A laptop panel: the outline is anchored, and the space right of it holds one pane.
  const p = await fresh({ width: 1210, height: 800 });
  const dock = () => p.locator('[data-dock]').evaluate((e) => ({ side: e.getAttribute('data-dock'), open: e.hasAttribute('data-open') }));
  const box = (sel: string) =>
    p.locator(sel).first().evaluate((e) => {
      const r = e.getBoundingClientRect();
      const s = document.querySelector('[data-canvas]')!.getBoundingClientRect();
      return { left: Math.round(r.left - s.left), right: Math.round(r.right - s.left), width: Math.round(r.width) };
    });
  try {
    assert.deepEqual(await dock(), { side: 'anchored', open: true });
    // A side trip slides your place away under the outline, which stays; the trip starts at its edge.
    await p.locator('[data-place] [data-name]').first().click();
    await p.waitForFunction(() => document.querySelector('[data-canvas]')!.scrollLeft > 0);
    await settled(p);
    assert.equal((await box('[data-dock]')).left, 0, 'the outline is pinned');
    const [outline, yours, side] = [await box('[data-dock]'), await box('[data-place]'), await box(TRIP)];
    assert.equal(side.right, 1210, 'the trip rests against the right edge of the view');
    assert.equal(side.left, yours.right + 24, 'a gutter apart');
    assert.ok(Math.abs(yours.right - outline.right - (1210 - 280) * 0.1) <= 1, `a tenth of your place stays in sight: ${yours.right - outline.right}px`);
    // o folds it to a rail, the panes widen to two columns, and the choice is kept.
    await p.locator(`${TRIP} header`).click();
    await p.keyboard.press('o');
    assert.deepEqual(await dock(), { side: 'anchored', open: false });
    assert.equal((await box('[data-dock]')).width, 40);
    await p.waitForTimeout(1800); // the canvas is saved a moment after it changes
    await p.reload();
    await drawn(p, `${T}gateway.go`);
    assert.equal((await dock()).open, false, 'remembered');
    // The side trip is back too: the canvas is kept with the review, not with the page.
    await p.locator(`${TRIP} [data-name-looked-up]`).waitFor();
    assert.equal(await p.locator(TRIP).count(), 1);
    await p.locator(`${TRIP} [data-close]`).click();
    await count(p, 0);
    // The hint is a pane wide: widening your place pushes it into the scroll area instead of squeezing it.
    await p.locator('[data-place]').getByRole('radio', { name: 'Two thirds of the view' }).click();
    assert.ok((await box('[data-ghost]')).width >= 500, 'the hint keeps a pane width');
    await p.locator('[data-rail]').click();
    assert.equal((await dock()).open, true);
  } finally {
    await p.close();
  }
  // A narrow panel: the outline floats over the panes, moves none of them, and closes once a file is picked.
  const n = await fresh({ width: 800, height: 800 });
  try {
    const homeLeft = () => n.locator('[data-place]').evaluate((e) => Math.round(e.getBoundingClientRect().left));
    const before = await homeLeft();
    assert.equal(await n.locator('[data-dock]').getAttribute('data-dock'), 'floating');
    await n.getByRole('button', { name: 'Show the outline' }).click();
    assert.ok(await n.locator('[data-dock]').evaluate((e) => e.hasAttribute('data-open')));
    assert.equal(await homeLeft(), before, 'opening it moves no pane');
    await n.locator(`a[data-file="${T}certificate.go"]`).click();
    await drawn(n, `${T}certificate.go`);
    await n.waitForFunction(() => !document.querySelector('[data-dock]')!.hasAttribute('data-open'));
    await shot('09-narrow', n);
  } finally {
    await n.close();
  }
});

test('side trips form a tree on the canvas: forks take lanes, origins stay in sight, the map shows and closes lines', { skip }, async () => {
  const p = await fresh({ width: 1512, height: 900 });
  const trips = () =>
    p.locator(TRIP).evaluateAll((els) =>
      els.map((e) => {
        const box = e.parentElement as HTMLElement;
        return { name: e.querySelector('[data-title]')!.textContent!, left: box.offsetLeft, top: box.offsetTop, height: box.offsetHeight, focus: e.hasAttribute('data-focus') };
      }),
    );
  const names = async () => (await trips()).map((x) => x.name);
  const focused = async () => (await trips()).find((x) => x.focus)?.name;
  const seen = (name: string) =>
    trip(p, name).evaluate((e) => {
      const r = e.getBoundingClientRect();
      const v = document.querySelector('[data-canvas]')!.getBoundingClientRect();
      const inset = document.querySelector('[data-dock]')!.getBoundingClientRect().right;
      const [l, rt] = [Math.max(r.left, inset), Math.min(r.right, v.right)];
      return rt > l && r.bottom > v.top && r.top < v.bottom ? { left: Math.round(l - v.left), right: Math.round(rt - v.left), top: Math.round(r.top - v.top), all: l === r.left && rt === r.right } : null;
    });
  try {
    await openFile(p, `${T}certificate.go`);
    // One line: decide, then its call site.
    await p.locator('[data-place] [data-name="decide"]').first().click();
    await trip(p, 'decide').locator('[data-loc$="certificate.go:471"]').click();
    await trip(p, 'certificate.go:471').locator('[data-line]').first().waitFor();
    // Back in decide, another name: a fork, on the lane below, starting where the first line continued.
    await trip(p, 'decide').locator('[data-name="certState"]').first().click();
    await trip(p, 'certState').locator('[data-name-looked-up]').waitFor();
    assert.deepEqual(await chips(p), ['certificate.go', 'decide', 'certState']);
    // The fork is a lane down, yet the pane it came from is still beside it: decide spans both lanes.
    await settled(p);
    const [origin, fork] = [await seen('decide'), await seen('certState')];
    assert.ok(origin?.all && fork?.all && origin.top === 0 && fork.top === 0, 'the fork and its origin are both wholly in view');
    assert.equal(fork!.left, origin!.right + 24, 'the fork sits a gutter right of the pane it came from');
    assert.equal(await seen('certificate.go:471'), null, 'the other line is out of sight, a lane up');

    // And a third line straight from your place.
    await p.keyboard.press('Escape');
    await atStart(p);
    await p.locator('[data-place] [data-name="apply"]').first().click();
    await trip(p, 'apply').locator('[data-name-looked-up]').waitFor();
    assert.equal(await tally(p), '3 lines of inquiry');
    const at = Object.fromEntries((await trips()).map((x) => [x.name, x]));
    assert.equal(at['certificate.go:471']!.top, at.decide!.top, 'the first trip from a pane stays on its lane');
    assert.ok(at.certState!.top > at.decide!.top && at.apply!.top > at.certState!.top, 'each fork takes the next lane down');
    assert.equal(at.certState!.left, at['certificate.go:471']!.left, 'both trips from decide start beside it');
    assert.equal(at.apply!.left, at.decide!.left, 'both trips from your place start beside it');
    assert.ok(at.decide!.height > at.certState!.height * 2, 'decide spans the two lanes that grew from it');
    assert.equal(await p.locator('[data-plane] svg path').count(), 4, 'a line joins each pane to the one it was opened from');
    assert.equal(await p.locator('[data-place] [data-forks]').textContent(), '2 lines from here');

    // The wheel over code scrolls the code and leaves the canvas alone; over a pane's header it moves
    // the canvas, which settles on the next lane.
    await p.keyboard.press('Escape');
    await atStart(p);
    const code = (await p.locator('[data-place] [data-scroller]').boundingBox())!;
    await p.mouse.move(code.x + 200, code.y + 300);
    await p.mouse.wheel(0, 600);
    await p.waitForFunction(() => document.querySelector('[data-place] [data-scroller]')!.scrollTop > 0);
    await p.waitForTimeout(500);
    assert.deepEqual(await scrolled(p), [0, 0], 'the canvas stays while code scrolls');
    const header = (await p.locator('[data-place] header').boundingBox())!;
    await p.mouse.move(header.x + 200, header.y + 15);
    await p.mouse.wheel(0, 600);
    await p.waitForFunction((top) => Math.abs(document.querySelector('[data-canvas]')!.scrollTop - top) < 2, at.certState!.top);
    assert.deepEqual(await chips(p), ['certificate.go', 'decide', 'certState'], 'the trail bar follows the lane in view');

    // The map: every pane in view at once. Clicking one returns to it at full size.
    await p.keyboard.press('m');
    const fits = await p.evaluate(() => {
      const view = document.querySelector('[data-canvas]')!.getBoundingClientRect();
      return [...document.querySelectorAll('section[data-pane]')].every((e) => {
        const r = e.getBoundingClientRect();
        return r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom;
      });
    });
    assert.ok(fits, 'the whole tree fits the view');
    await shot('07-map', p);
    await trip(p, 'certificate.go:471').locator('[data-card]').click();
    assert.equal(await p.locator('[data-canvas]').evaluate((e) => e.hasAttribute('data-map')), false);
    assert.deepEqual(await chips(p), ['certificate.go', 'decide', 'certificate.go:471']);

    // J goes to the line below; h back to the pane both lines came from, without leaving that line.
    await p.keyboard.press('Shift+J');
    assert.equal(await focused(), 'certState');
    await p.keyboard.press('h');
    assert.equal(await focused(), 'decide');
    assert.deepEqual(await chips(p), ['certificate.go', 'decide', 'certState']);

    // On the map, Shift and a close button close a whole sub-branch.
    await p.keyboard.press('m');
    await trip(p, 'decide').locator('[data-map-close]').click({ modifiers: ['Shift'] });
    assert.deepEqual(await names(), ['apply']);
    await said(p, /^Closed 3 panes/);
    assert.equal(await tally(p), '1 line of inquiry');
    // And x, at full size, closes the focused pane.
    await trip(p, 'apply').locator('[data-card]').click();
    await p.keyboard.press('x');
    assert.deepEqual(await names(), []);
  } finally {
    await p.close();
  }
});

test('a file clicked in the outline starts its own tree and leaves the exploration under way alone', { skip }, async () => {
  const p = await fresh({ width: 1512, height: 900 });
  const file = (name: string) => p.locator(`a[data-file="${T}${name}"]`).click();
  const place = () => p.locator('[data-place]').getAttribute('data-place');
  /** The files open on the canvas, top to bottom, with the lane each starts on. */
  const roots = () =>
    p.locator('section[data-root]').evaluateAll((els) =>
      els.map((e) => {
        const view = document.querySelector('[data-canvas]')!.clientHeight + 24;
        return `${e.querySelector('header span')!.textContent}: ${e.querySelector('h2')!.textContent} on lane ${Math.round((e.parentElement as HTMLElement).offsetTop / view)}`;
      }),
    );
  const trips = () => p.locator(`${TRIP} [data-title]`).allTextContents();
  try {
    await openFile(p, `${T}certificate.go`);
    assert.deepEqual(await roots(), ['your place: certificate.go on lane 0'], 'a root nothing was opened from is reused');
    await p.locator('[data-place] [data-name="decide"]').first().click();
    await trip(p, 'decide').locator('[data-name-looked-up]').waitFor();

    // Another file: a second tree below. The first, and its side trip, stay.
    await file('gateway.go');
    await drawn(p, `${T}gateway.go`);
    assert.deepEqual(await roots(), ['file: certificate.go on lane 0', 'your place: gateway.go on lane 1']);
    assert.deepEqual(await trips(), ['decide']);
    assert.equal(await place(), `${T}gateway.go`);
    await p.waitForFunction(() => document.querySelector('[data-canvas]')!.scrollTop > 0);
    assert.equal(await tally(p), '1 line of inquiry in 2 files');

    // Back to the first file: its tree is as it was, and no third root appears.
    await file('certificate.go');
    await p.waitForFunction(() => document.querySelector('[data-canvas]')!.scrollTop === 0);
    assert.deepEqual(await roots(), ['your place: certificate.go on lane 0', 'file: gateway.go on lane 1']);

    // From gateway.go, where nothing was opened, another file takes its root over.
    await file('gateway.go');
    await drawn(p, `${T}gateway.go`);
    await file('statestore.go');
    await drawn(p, `${T}statestore.go`);
    assert.deepEqual(await roots(), ['file: certificate.go on lane 0', 'your place: statestore.go on lane 1']);

    // The map closes a whole file's tree. The last file stays: it is your place.
    await p.locator('.raven-root').focus();
    await p.keyboard.press('m');
    await p.locator(`section[data-root$="certificate.go"] [data-map-close]`).click();
    await said(p, /^Closed certificate\.go and its 1 side trip\.$/);
    assert.deepEqual(await roots(), ['your place: statestore.go on lane 0']);
    assert.deepEqual(await trips(), []);
    await p.locator(`section[data-root$="statestore.go"] [data-map-close]`).click();
    await said(p, /stays: it is your place\.$/);
    assert.deepEqual(await roots(), ['your place: statestore.go on lane 0']);
  } finally {
    await p.close();
  }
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
    const lines = await timed('queries.sql.go (8,787 lines) peeked at in a side trip', async () => {
      await p.getByRole('button', { name: `Peek at ${Q}` }).click();
      await peek.locator('[data-line]').first().waitFor({ timeout: 60_000 });
      return peek.locator('[data-line]').count();
    });
    assert.ok(lines > 0, 'its lines are drawn');
    await shot('10-peek', p);
  } finally {
    await p.close();
  }
});

test('light theme renders', { skip }, async () => {
  const light = await fresh({ width: 1280, height: 800 }, '&theme=light');
  assert.equal(new URL(light.url()).searchParams.get('theme'), 'light');
  assert.equal(await light.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)');
  await shot('05-light', light);
  await light.close();
});
