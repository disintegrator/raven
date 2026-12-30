/// <reference lib="dom" />
// The canvas and its side trips, in a real browser on the page the real server gives: every file
// opened is the root of a tree of side trips, laid out on lanes, kept with the review. ui.test.ts
// checks the same on a large change. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultSettings, ReviewEngine } from '@raven/core';
import { snapshotHtml } from '@raven/protocol';
import { buildScript } from '@raven/ui/build';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-canvas-'));
const offline = async () => { throw new Error('offline'); };
const HINT = 'Close this pane (x). Hold Shift to close the panes opened from it too (Shift+x)';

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

// Two files: square.go calls Measure, which shape.go defines. With `more`, a
// third changed file, circle.go, for the files that are roots of trees of their own.
function repository(more = false): string {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': 'package app\n\nfunc Measure(n int) int {\n\treturn n\n}\n', 'square.go': 'package app\n\ntype Square struct{ side int }\n', ...(more ? { 'circle.go': 'package app\n' } : {}) });
  repo.git('branch', 'base');
  repo.commit('second', {
    'square.go': 'package app\n\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(2)\n}\n',
    'shape.go': 'package app\n\n// Measure gives n back.\nfunc Measure(n int) int {\n\treturn n\n}\n',
    ...(more ? { 'circle.go': 'package app\n\nfunc round() int { return Measure(3) }\n' } : {}),
  });
  return repo.dir;
}

// A long file, as in code.test.ts: calc.go, 240 small functions one a line from line 3, every
// twelfth rewritten. note.go is new.
const N = 240;
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: N }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;
function long(): string {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false) });
  repo.git('branch', 'base');
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  return repo.dir;
}

interface Opened {
  page: Page;
  /** The folder the review is kept in. */
  state: string;
}

/** A page on that change, with a state folder of its own, at `file`. */
async function open(dir: string, file: string, viewport = { width: 1500, height: 900 }): Promise<Opened> {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const state = mkdtempSync(join(scratch, 'state-'));
  const served = await serve({ dir, base: 'base', head: 'HEAD', title: 'Count the squares', port: 0, host: '127.0.0.1', engine: { stateRoot: state, settings, gh: offline } });
  servers.push(served);
  const page = await browser!.newPage({ viewport, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.locator('[data-place] [data-line]').first().waitFor();
  if (!(await page.locator(`[data-place="${file}"]`).count())) await goFile(page, file);
  return { page, state };
}
const goFile = async (page: Page, path: string) => {
  await page.locator(`a[data-file="${path}"]`).click();
  await page.locator(`[data-place="${path}"] [data-path="${path}"] [data-line]`).first().waitFor();
};

const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (page: Page, name: string) => page.locator(TRIP, { has: page.locator(`[data-title]:text-is("${name}")`) });
/** Every side trip: its name, where it hangs from, where its wrapper lies on the plane, and whether it has focus. */
const trips = (page: Page) =>
  page.locator(TRIP).evaluateAll((els) =>
    els.map((e) => {
      const box = e.parentElement as HTMLElement;
      return { name: e.querySelector('[data-title]')!.textContent!, from: e.querySelector('[data-from]')!.textContent!, left: box.offsetLeft, top: box.offsetTop, focus: e.hasAttribute('data-focus') };
    }),
  );
const names = async (page: Page) => (await trips(page)).map((t) => t.name);
const tree = async (page: Page) => (await trips(page)).map((t) => `${t.name} ${t.from}`);
const focused = async (page: Page) => (await trips(page)).find((t) => t.focus)?.name ?? ((await page.locator('[data-place][data-focus]').count()) ? 'your place' : 'nothing');
const count = (page: Page, n: number) => page.waitForFunction((want) => document.querySelectorAll('section[data-pane]:not([data-pane="home"])').length === want, n);
const said = (page: Page, text: string | RegExp) => page.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();
const doomed = (page: Page) => page.locator('[data-doomed]').evaluateAll((els) => els.map((e) => e.getAttribute('data-doomed')));
const onMap = (page: Page) => page.locator('[data-canvas]').evaluate((e) => e.hasAttribute('data-map'));
const tally = (page: Page) => page.locator('[data-tally]').textContent();
const chips = (page: Page) => page.locator('[data-chip]').allTextContents();
const scrolled = (page: Page) => page.locator('[data-canvas]').evaluate((s) => [Math.round(s.scrollLeft), Math.round(s.scrollTop)]);
/** Waits until the canvas has stopped gliding: the same scroll position on two reads, 200 ms apart. */
const settled = async (page: Page) => {
  for (let was = await scrolled(page), tries = 0; tries < 30; tries++) {
    await page.waitForTimeout(200);
    const now = await scrolled(page);
    if (now.join() === was.join()) return;
    was = now;
  }
};
/**
 * The canvas is saved a moment after it changes: waits for that save to be answered, or, when none
 * comes (it was saved already, or there is nothing new to save), long enough to know none is coming.
 */
const saved = (page: Page) => page.waitForResponse((r) => r.url().includes('/api/rpc/canvas.set'), { timeout: 1800 }).then(() => {}, () => {});

test('a close takes one pane and keeps what was opened from it; with Shift it takes that too', { skip }, async () => {
  const { page } = await open(repository(), 'square.go');
  const placeWidth = () => page.locator('[data-place]').evaluate((e) => e.getBoundingClientRect().width);
  const wide = await placeWidth();
  // One line three panes long, and a fork from its first pane:
  //   square.go > Measure > shape.go:3 > n
  //                       > square.go:6
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('h3').first().waitFor();
  assert.equal(await placeWidth(), wide, 'your place keeps its width as a side trip opens beside it');
  await trip(page, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await trip(page, 'shape.go:3').locator('[data-line]').first().waitFor();
  await trip(page, 'shape.go:3').locator('[data-name="n"]').first().click();
  await trip(page, 'n').locator('[data-name-looked-up]').waitFor();
  await trip(page, 'Measure').locator('[data-loc="square.go:6"]').click();
  await trip(page, 'square.go:6').locator('[data-line]').first().waitFor();
  assert.deepEqual(await tree(page), ['Measure from square.go', 'shape.go:3 from Measure', 'n from shape.go:3', 'square.go:6 from Measure']);
  // A place already on the tree is gone back to, not opened twice.
  await trip(page, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await page.waitForFunction(() => document.querySelector('section[data-pane][data-focus] [data-title]')?.textContent === 'shape.go:3');
  assert.equal(await page.locator(TRIP).count(), 4);
  const was = Object.fromEntries((await trips(page)).map((t) => [t.name, t]));
  assert.ok(was['square.go:6']!.top > was['shape.go:3']!.top && was.n!.top === was['shape.go:3']!.top, 'the fork is a lane below the line');
  assert.equal(await trip(page, 'shape.go:3').locator('[data-close]').getAttribute('title'), HINT);

  // The close button takes the pane in the middle of the line, and only that. What was opened from it
  // hangs from the pane before it, on the lane it had, one step in. It takes the focus the closed pane had.
  await trip(page, 'shape.go:3').locator('[data-close]').click();
  await count(page, 3);
  assert.deepEqual(await tree(page), ['Measure from square.go', 'n from Measure', 'square.go:6 from Measure']);
  const now = Object.fromEntries((await trips(page)).map((t) => [t.name, t]));
  assert.deepEqual([now.n!.top, now.n!.left], [was.n!.top, was['shape.go:3']!.left], 'n keeps its lane and stands where the closed pane stood');
  assert.deepEqual([now['square.go:6']!.top, now['square.go:6']!.left, now.Measure!.left], [was['square.go:6']!.top, was['square.go:6']!.left, was.Measure!.left], 'nothing else moved');
  assert.equal(await focused(page), 'n');
  assert.equal(await page.locator('[data-plane] svg path').count(), 3, 'a line joins each pane to the one it hangs from');
  assert.equal(await page.locator('[data-slot="toast"]').count(), 0, 'closing at full size needs no announcement');

  // The tree is kept as it is now: after a reload, n still hangs from Measure.
  await saved(page);
  await page.reload();
  await count(page, 3);
  assert.deepEqual(await tree(page), ['Measure from square.go', 'n from Measure', 'square.go:6 from Measure']);

  // x does the same for the pane in focus. Measure goes; both lines now start at your place, and the
  // first of them has the focus.
  await trip(page, 'Measure').locator('[data-title]').click();
  assert.equal(await focused(page), 'Measure');
  await page.keyboard.press('x');
  await count(page, 2);
  assert.deepEqual(await tree(page), ['n from square.go', 'square.go:6 from square.go']);
  assert.equal(await focused(page), 'n');

  // Shift and x take the pane in focus with everything opened from it. Caps Lock is not Shift: a
  // capital X typed with Shift up closes one pane.
  await trip(page, 'n').locator('[data-loc]').first().click();
  await count(page, 3);
  const opened = (await trips(page)).find((t) => t.from === 'from n')!.name;
  await trip(page, opened).locator('[data-line]').first().waitFor();
  await trip(page, 'n').locator('[data-title]').click();
  await page.keyboard.press('X');
  await count(page, 2);
  assert.deepEqual(await tree(page), ['square.go:6 from square.go', `${opened} from square.go`], 'a capital X with Shift up closed n alone');
  await trip(page, opened).locator('[data-close]').click();
  await count(page, 1);
  await trip(page, 'square.go:6').locator('[data-name="Square"]').first().click();
  await trip(page, 'Square').locator('[data-name-looked-up]').waitFor();
  await trip(page, 'Square').locator('[data-name="side"]').first().click();
  await trip(page, 'side').locator('[data-name-looked-up]').waitFor();
  await count(page, 3);
  await trip(page, 'square.go:6').locator('[data-title]').click();
  assert.equal(await focused(page), 'square.go:6');
  await page.keyboard.press('Shift+X');
  await count(page, 0);
  assert.equal(await focused(page), 'your place');

  // Shift and the close button do the same: the pane, and the two opened one after the other from it.
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('h3').first().waitFor();
  await trip(page, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await trip(page, 'shape.go:3').locator('[data-name="n"]').first().click();
  await trip(page, 'n').locator('[data-name-looked-up]').waitFor();
  await page.locator('[data-place] [data-name="Square"]').first().click();
  await trip(page, 'Square').locator('[data-name-looked-up]').waitFor();
  assert.deepEqual(await tree(page), ['Measure from square.go', 'shape.go:3 from Measure', 'n from shape.go:3', 'Square from square.go']);
  await trip(page, 'Measure').locator('[data-close]').click({ modifiers: ['Shift'] });
  await count(page, 1);
  assert.deepEqual(await tree(page), ['Square from square.go'], 'the other line from your place stays');
  await page.close();
});

test('the trail bar starts with a menu, of the map, the way back and closing side trips, that a long line cannot push away', { skip }, async () => {
  const { page } = await open(repository(), 'square.go', { width: 900, height: 700 });
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await trip(page, 'shape.go:3').locator('[data-name="n"]').first().click();
  await trip(page, 'n').locator('[data-name-looked-up]').waitFor();
  // It is the first thing in the bar, and in sight however long the line in view is.
  const bar = page.locator('[data-journey]');
  const menu = bar.locator('[data-slot="menu-trigger"]');
  assert.equal(await bar.evaluate((e) => e.firstElementChild?.getAttribute('data-slot')), 'menu-trigger');
  const [b, m] = await Promise.all([bar.boundingBox(), menu.boundingBox()]);
  assert.ok(b && m && m.x >= b.x && m.x + m.width <= b.x + b.width, 'the menu is in sight');
  assert.equal(await tally(page), '1 line of inquiry');
  await menu.click();
  await page.getByRole('menuitemcheckbox', { name: /^Map/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-canvas]')?.hasAttribute('data-map'));
  await menu.click();
  assert.equal(await page.getByRole('menuitemcheckbox', { name: /^Map/ }).getAttribute('aria-checked'), 'true');
  await page.getByRole('menuitemcheckbox', { name: /^Map/ }).click();
  await page.waitForFunction(() => !document.querySelector('[data-canvas]')?.hasAttribute('data-map'));
  await trip(page, 'n').click();
  await menu.click();
  await page.getByRole('menuitem', { name: /^Back to my place/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-place][data-focus]'));
  await menu.click();
  await page.getByRole('menuitem', { name: 'Close side trips' }).click();
  await count(page, 0);
  await page.close();
});

test('on the map, a close button says what it left standing', { skip }, async () => {
  const { page } = await open(repository(), 'square.go');
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('h3').first().waitFor();
  await trip(page, 'Measure').locator('[data-loc="shape.go:3"]').click();
  await trip(page, 'shape.go:3').locator('[data-line]').first().waitFor();
  await trip(page, 'Measure').locator('[data-loc="square.go:6"]').click();
  await trip(page, 'square.go:6').locator('[data-line]').first().waitFor();

  await page.keyboard.press('m');
  const close = trip(page, 'Measure').locator('[data-map-close]');
  assert.equal(await close.getAttribute('title'), HINT);
  await close.hover();
  assert.deepEqual(await doomed(page), ['Measure'], 'the mark is on the one pane that would go');
  await page.keyboard.down('Shift');
  await page.waitForFunction(() => document.querySelectorAll('[data-doomed]').length === 3);
  assert.deepEqual(await doomed(page), ['Measure', 'shape.go:3', 'square.go:6']);
  await page.keyboard.up('Shift');
  await page.waitForFunction(() => document.querySelectorAll('[data-doomed]').length === 1);
  await close.click();
  assert.deepEqual(await names(page), ['shape.go:3', 'square.go:6']);
  await said(page, 'Closed 1 pane. The 2 panes opened from it stay: hold Shift to close those too.');
  assert.deepEqual(await doomed(page), [], 'no mark is left on what stayed');
  assert.equal(await onMap(page), true, 'the map stays open');
  assert.equal(await tally(page), '2 lines of inquiry');
  assert.deepEqual(await page.locator(`${TRIP} [data-from]`).allTextContents(), ['from square.go', 'from square.go']);

  // A pane nothing was opened from: one pane, said plainly.
  await trip(page, 'square.go:6').locator('[data-map-close]').click();
  await said(page, /^Closed 1 pane\.$/);
  assert.deepEqual(await names(page), ['shape.go:3']);
  await page.close();
});

test('a pane has its three widths as a group of choices, and w still goes through them', { skip }, async () => {
  const { page } = await open(long(), 'calc.go');
  const HOME = page.locator('[data-place]');
  const group = (pane: ReturnType<Page['locator']>, of: string) =>
    pane.getByRole('radiogroup', { name: `Width of ${of}` }).evaluate((el) => {
      const items = [...el.querySelectorAll('[role="radio"]')];
      return {
        choices: items.map((b) => `${b.textContent}${b.getAttribute('aria-checked') === 'true' ? '*' : ''}`).join(' | '),
        names: items.map((b) => b.getAttribute('aria-label')).join(', '),
      };
    });
  const width = (pane: ReturnType<Page['locator']>) => pane.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const choose = (pane: ReturnType<Page['locator']>, name: string) => pane.getByRole('radio', { name }).click();

  assert.deepEqual(await group(HOME, 'calc.go'), { choices: '1/2* | 2/3 | 1/1', names: 'Half the view, Two thirds of the view, The whole view' });
  const half = await width(HOME);
  await choose(HOME, 'Two thirds of the view');
  assert.equal((await group(HOME, 'calc.go')).choices, '1/2 | 2/3* | 1/1');
  const twoThirds = await width(HOME);
  await choose(HOME, 'The whole view');
  assert.equal((await group(HOME, 'calc.go')).choices, '1/2 | 2/3 | 1/1*');
  const full = await width(HOME);
  assert.ok(half < twoThirds && twoThirds < full, `each is wider than the one before: ${half}, ${twoThirds}, ${full}`);
  assert.ok(Math.abs(twoThirds / half - 4 / 3) < 0.06, `two thirds of the view is a third more than half: ${half} and ${twoThirds}`);
  // Straight to any of them, not only the next.
  await choose(HOME, 'Half the view');
  assert.deepEqual([(await group(HOME, 'calc.go')).choices, await width(HOME)], ['1/2* | 2/3 | 1/1', half]);
  // w goes through them, as before. (A key pressed on a choice is the choice's, as arrows are: the focus goes elsewhere first.)
  await page.locator('[data-place] h2').click();
  await page.keyboard.press('w');
  await page.waitForFunction(() => document.querySelector('[data-place] [data-widths] [role="radio"][aria-checked="true"]')?.textContent === '2/3');
  assert.equal(await width(HOME), twoThirds);
  await page.keyboard.press('w');
  await page.keyboard.press('w');
  await page.waitForFunction(() => document.querySelector('[data-place] [data-widths] [role="radio"][aria-checked="true"]')?.textContent === '1/2');

  // A side trip has the same choice, and no Diff | File: it shows a name or a place, not a changed file.
  await page.locator('[data-place] [data-line="add"] [data-name="f012"]').first().click();
  const TRIP_ = trip(page, 'f012');
  await TRIP_.locator('h3').first().waitFor();
  assert.equal(await TRIP_.getByRole('radiogroup', { name: /How much of/ }).count(), 0);
  assert.equal((await group(TRIP_, 'f012')).choices, '1/2* | 2/3 | 1/1');
  const tripHalf = await width(TRIP_);
  await choose(TRIP_, 'The whole view');
  assert.equal((await group(TRIP_, 'f012')).choices, '1/2 | 2/3 | 1/1*');
  assert.ok((await width(TRIP_)) > tripHalf);
  await TRIP_.locator('[data-title]').click();
  await page.keyboard.press('w');
  await page.waitForFunction(() => document.querySelector('section[data-pane]:not([data-pane="home"]) [data-widths] [role="radio"][aria-checked="true"]')?.textContent === '1/2');
  assert.equal(await width(TRIP_), tripHalf);
  // The width is kept with the canvas, as it was: after a reload the trip is as wide as it was left.
  await choose(TRIP_, 'Two thirds of the view');
  await saved(page);
  await page.reload();
  await TRIP_.locator('h3').first().waitFor();
  assert.equal((await group(TRIP_, 'f012')).choices, '1/2 | 2/3* | 1/1');
  await page.close();
});

test('side trips form a tree on the canvas: forks take lanes, origins stay in sight, the map shows and closes lines', { skip }, async () => {
  const { page } = await open(repository(), 'square.go', { width: 1512, height: 900 });
  /** Where a pane shows in the canvas view, right of the outline, or null when none of it does. */
  const seen = (name: string) =>
    trip(page, name).evaluate((e) => {
      const r = e.getBoundingClientRect();
      const v = document.querySelector('[data-canvas]')!.getBoundingClientRect();
      const inset = document.querySelector('[data-dock]')!.getBoundingClientRect().right;
      const [l, rt] = [Math.max(r.left, inset), Math.min(r.right, v.right)];
      return rt > l && r.bottom > v.top && r.top < v.bottom ? { left: Math.round(l - v.left), right: Math.round(rt - v.left), top: Math.round(r.top - v.top), all: l === r.left && rt === r.right } : null;
    });
  // One line: Measure, then its call site.
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('[data-loc="square.go:6"]').click();
  await trip(page, 'square.go:6').locator('[data-line]').first().waitFor();
  // Back in Measure, another name: a fork, on the lane below, starting where the first line continued.
  await trip(page, 'Measure').locator('[data-name="n"]').first().click();
  await trip(page, 'n').locator('[data-name-looked-up]').waitFor();
  assert.deepEqual(await chips(page), ['square.go', 'Measure', 'n']);
  // The fork is a lane down, yet the pane it came from is still beside it: Measure spans both lanes.
  await settled(page);
  const [origin, fork] = [await seen('Measure'), await seen('n')];
  assert.ok(origin?.all && fork?.all && origin.top === 0 && fork.top === 0, 'the fork and its origin are both wholly in view');
  assert.equal(fork!.left, origin!.right + 24, 'the fork sits a gutter right of the pane it came from');
  assert.equal(await seen('square.go:6'), null, 'the other line is out of sight, a lane up');

  // And a third line straight from your place.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => { const s = document.querySelector('[data-canvas]')!; return s.scrollTop === 0 && s.scrollLeft === 0; });
  await page.locator('[data-place] [data-name="Square"]').first().click();
  await trip(page, 'Square').locator('[data-name-looked-up]').waitFor();
  assert.equal(await tally(page), '3 lines of inquiry');
  const at = Object.fromEntries((await trips(page)).map((x) => [x.name, x]));
  const height = (name: string) => trip(page, name).evaluate((e) => (e.parentElement as HTMLElement).offsetHeight);
  assert.equal(at['square.go:6']!.top, at.Measure!.top, 'the first trip from a pane stays on its lane');
  assert.ok(at.n!.top > at.Measure!.top && at.Square!.top > at.n!.top, 'each fork takes the next lane down');
  assert.equal(at.n!.left, at['square.go:6']!.left, 'both trips from Measure start beside it');
  assert.equal(at.Square!.left, at.Measure!.left, 'both trips from your place start beside it');
  assert.ok((await height('Measure')) > (await height('n')) * 2, 'Measure spans the two lanes that grew from it');
  assert.equal(await page.locator('[data-plane] svg path').count(), 4, 'a line joins each pane to the one it was opened from');
  assert.equal(await page.locator('[data-place] [data-forks]').textContent(), '2 lines from here');

  // The wheel over code scrolls the code and leaves the canvas alone; over a pane's header it moves
  // the canvas, which settles on the next lane.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => { const s = document.querySelector('[data-canvas]')!; return s.scrollTop === 0 && s.scrollLeft === 0; });
  const code = (await page.locator('[data-place] [data-scroller]').boundingBox())!;
  await page.mouse.move(code.x + 200, code.y + 100);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(500);
  assert.deepEqual(await scrolled(page), [0, 0], 'the canvas stays while code scrolls');
  const header = (await page.locator('[data-place] header').boundingBox())!;
  await page.mouse.move(header.x + 200, header.y + 15);
  await page.mouse.wheel(0, 600);
  await page.waitForFunction((top) => Math.abs(document.querySelector('[data-canvas]')!.scrollTop - top) < 2, at.n!.top);
  assert.deepEqual(await chips(page), ['square.go', 'Measure', 'n'], 'the trail bar follows the lane in view');

  // The map: every pane in view at once. Clicking one returns to it at full size.
  await page.keyboard.press('m');
  const fits = await page.evaluate(() => {
    const view = document.querySelector('[data-canvas]')!.getBoundingClientRect();
    return [...document.querySelectorAll('section[data-pane]')].every((e) => {
      const r = e.getBoundingClientRect();
      return r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom;
    });
  });
  assert.ok(fits, 'the whole tree fits the view');
  const scale = await page.locator('[data-plane]').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
  assert.ok(scale < 0.7, `the map is zoomed out: ${scale}`);
  await trip(page, 'square.go:6').locator('[data-card]').click();
  assert.equal(await onMap(page), false);
  assert.deepEqual(await chips(page), ['square.go', 'Measure', 'square.go:6']);

  // J goes to the line below; h back to the pane both lines came from, without leaving that line.
  await page.keyboard.press('Shift+J');
  assert.equal(await focused(page), 'n');
  await page.keyboard.press('h');
  assert.equal(await focused(page), 'Measure');
  assert.deepEqual(await chips(page), ['square.go', 'Measure', 'n']);

  // On the map, a pane's close button marks what would go: the pane alone, and with Shift held
  // everything opened from it too. Shift and a click close that whole sub-branch.
  await page.keyboard.press('m');
  await trip(page, 'Measure').locator('[data-map-close]').hover();
  assert.deepEqual(await doomed(page), ['Measure']);
  await page.keyboard.down('Shift');
  await page.waitForFunction(() => document.querySelectorAll('[data-doomed]').length === 3);
  assert.deepEqual(await doomed(page), ['Measure', 'square.go:6', 'n']);
  await page.keyboard.up('Shift');
  await page.waitForFunction(() => document.querySelectorAll('[data-doomed]').length === 1);
  assert.deepEqual(await doomed(page), ['Measure'], 'letting Shift go takes the marks back');
  await trip(page, 'Measure').locator('[data-map-close]').click({ modifiers: ['Shift'] });
  assert.deepEqual(await names(page), ['Square']);
  await said(page, /^Closed 3 panes/);
  assert.equal(await onMap(page), true, 'the map stays open');
  assert.equal(await tally(page), '1 line of inquiry');
  // And x, at full size, closes the focused pane.
  await trip(page, 'Square').locator('[data-card]').click();
  await page.keyboard.press('x');
  assert.deepEqual(await names(page), []);
  await page.close();
});

test('a file clicked in the outline starts its own tree and leaves the exploration under way alone', { skip }, async () => {
  const { page } = await open(repository(true), 'square.go', { width: 1512, height: 900 });
  /** The files open on the canvas, top to bottom, with the lane each starts on. */
  const roots = () =>
    page.locator('section[data-root]').evaluateAll((els) =>
      els.map((e) => {
        const view = document.querySelector('[data-canvas]')!.clientHeight + 24;
        return `${e.querySelector('header span')!.textContent}: ${e.querySelector('h2')!.textContent} on lane ${Math.round((e.parentElement as HTMLElement).offsetTop / view)}`;
      }),
    );
  const place = () => page.locator('a[data-file][aria-current="page"]').getAttribute('data-file');
  const top = () => page.locator('[data-canvas]').evaluate((s) => Math.round(s.scrollTop));
  assert.deepEqual(await roots(), ['your place: square.go on lane 0'], 'a root nothing was opened from is reused');
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('[data-name-looked-up]').waitFor();

  // Another file: a second tree below. The first, and its side trip, stay.
  await goFile(page, 'shape.go');
  assert.deepEqual(await roots(), ['file: square.go on lane 0', 'your place: shape.go on lane 1']);
  assert.deepEqual(await names(page), ['Measure']);
  assert.equal(await place(), 'shape.go');
  await page.waitForFunction(() => document.querySelector('[data-canvas]')!.scrollTop > 0);
  assert.equal(await tally(page), '1 line of inquiry in 2 files');
  // The keys still belong to the review after a click in the outline.
  await page.keyboard.press('m');
  assert.equal(await onMap(page), true);
  await page.keyboard.press('m');

  // Back to the first file: its tree is as it was, and no third root appears.
  await goFile(page, 'square.go');
  assert.deepEqual(await roots(), ['your place: square.go on lane 0', 'file: shape.go on lane 1']);
  await page.waitForFunction(() => document.querySelector('[data-canvas]')!.scrollTop === 0);
  assert.ok(await page.locator('[data-place="square.go"] [data-unit-head]').first().isVisible(), 'it still shows its file');

  // From shape.go, where nothing was opened, another file takes its root over.
  await goFile(page, 'shape.go');
  await goFile(page, 'circle.go');
  assert.deepEqual(await roots(), ['file: square.go on lane 0', 'your place: circle.go on lane 1']);

  // Working in a tree makes its file your place.
  await page.keyboard.press('Escape');
  await settled(page);
  const before = await top();
  await page.keyboard.press('Shift+K');
  await page.waitForFunction((y) => document.querySelector('[data-canvas]')!.scrollTop < y, before);
  await page.waitForFunction(() => document.querySelector('a[data-file][aria-current="page"]')?.getAttribute('data-file') === 'square.go');
  assert.equal(new URL(page.url()).searchParams.get('file'), 'square.go');

  // The map closes a whole file's tree. Closing one elsewhere leaves your place where it is.
  await goFile(page, 'circle.go');
  await page.keyboard.press('m');
  const closeOf = (path: string) => page.locator(`section[data-root="${path}"] [data-map-close]`);
  await closeOf('square.go').hover();
  assert.deepEqual(await doomed(page), ['square.go', 'Measure']);
  await closeOf('square.go').click();
  await said(page, /^Closed square\.go and its 1 side trip\.$/);
  assert.deepEqual(await roots(), ['your place: circle.go on lane 0']);
  assert.deepEqual(await names(page), []);
  // The last tree closes too: nothing is open, and stays so through a reload.
  await closeOf('circle.go').click();
  await said(page, /^Closed circle\.go\. Nothing is open/);
  await page.locator('[data-nothing-open]').waitFor();
  assert.deepEqual(await roots(), []);
  assert.equal(new URL(page.url()).searchParams.get('tree'), '/');
  await saved(page);
  const bare = new URL(page.url());
  bare.search = `?t=${bare.searchParams.get('t')}`;
  await page.goto(bare.href);
  await page.locator('[data-nothing-open]').waitFor();
  assert.deepEqual(await roots(), []);
  // A file chosen in the outline opens again.
  await goFile(page, 'square.go');
  assert.deepEqual(await roots(), ['your place: square.go on lane 0']);
  await page.close();
});

test('the outline stays pinned while panes scroll, folds to a rail, and floats on a narrow panel', { skip }, async () => {
  // A laptop panel: the outline is anchored, and the space right of it holds one pane.
  const { page: p } = await open(repository(), 'square.go', { width: 1210, height: 800 });
  const dock = () => p.locator('[data-dock]').evaluate((e) => ({ side: e.getAttribute('data-dock'), open: e.hasAttribute('data-open') }));
  const box = (sel: string) =>
    p.locator(sel).first().evaluate((e) => {
      const r = e.getBoundingClientRect();
      const s = document.querySelector('[data-canvas]')!.getBoundingClientRect();
      return { left: Math.round(r.left - s.left), right: Math.round(r.right - s.left), width: Math.round(r.width) };
    });
  assert.deepEqual(await dock(), { side: 'anchored', open: true });
  assert.equal(await p.getByRole('radiogroup', { name: /^Width of/ }).count(), 0, 'one pane fits beside the outline: no width to choose');
  // A side trip slides your place away under the outline, which stays; the trip starts at its edge.
  await p.locator('[data-place] [data-name="Measure"]').first().click();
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
  await p.getByRole('radiogroup', { name: 'Width of square.go' }).waitFor();
  await saved(p);
  await p.reload();
  await p.locator('[data-place] [data-line]').first().waitFor();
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
  await p.close();

  // A narrow panel: the outline floats over the panes, moves none of them, and closes once a file is picked.
  const { page: n } = await open(repository(), 'square.go', { width: 800, height: 800 });
  const homeLeft = () => n.locator('[data-place]').evaluate((e) => Math.round(e.getBoundingClientRect().left));
  const before = await homeLeft();
  assert.equal(await n.locator('[data-dock]').getAttribute('data-dock'), 'floating');
  await n.getByRole('button', { name: 'Show the outline' }).click();
  assert.ok(await n.locator('[data-dock]').evaluate((e) => e.hasAttribute('data-open')));
  assert.equal(await homeLeft(), before, 'opening it moves no pane');
  await n.locator('a[data-file="shape.go"]').click();
  await n.locator('[data-place="shape.go"]').waitFor();
  await n.waitForFunction(() => !document.querySelector('[data-dock]')!.hasAttribute('data-open'));
  await n.close();
});

test('a skipped file is peeked at in a side trip, and a name in a removed line is looked up there', { skip }, async () => {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'app.go': 'package app\n\nfunc Old() int { return 1 }\n', 'package-lock.json': '{ "lockfileVersion": 3 }\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'app.go': 'package app\n\nfunc New() int { return 2 }\n', 'package-lock.json': '{ "lockfileVersion": 3, "packages": {} }\n' });
  const { page } = await open(repo.dir, 'app.go');
  await page.getByRole('button', { name: /Skipped by rules/ }).click();
  await page.getByRole('button', { name: 'Peek at package-lock.json' }).click();
  const peek = trip(page, 'package-lock.json');
  await peek.locator('[data-line]').first().waitFor();
  assert.match((await peek.locator('[data-where]').first().textContent())!, /^package-lock\.json:1skipped: Lockfile \(built-in list\)$/);
  // Shown as the file's code, about its first line, which is marked; read-only, and not the reviewer's to mark as viewed.
  assert.equal(await peek.getByRole('button', { name: /Mark file viewed|Viewed/ }).count(), 0);
  assert.equal(await peek.locator('[data-comment-line]').count(), 0);

  // A name in a removed line is looked up on the old side of the diff.
  await page.locator('[data-place] [data-line="remove"] [data-name="Old"]').click();
  await trip(page, 'Old').locator('[data-name-looked-up]').waitFor();
  assert.match((await trip(page, 'Old').locator('[data-info]').textContent())!, /removed/);
  await page.close();
});

/** The canvas record kept for the review in a state folder. */
function recordIn(state: string): string {
  const walk = (dir: string): string | undefined => {
    for (const name of readdirSync(dir)) {
      const at = join(dir, name);
      if (statSync(at).isDirectory()) {
        const found = walk(at);
        if (found) return found;
      } else if (name.endsWith('.canvas.json')) return at;
    }
    return undefined;
  };
  const found = walk(state);
  assert.ok(found, 'a canvas record is kept');
  return found;
}

test('a history pane kept with the canvas comes back with it, and is kept; a record that cannot be read is never saved over', { skip }, async () => {
  const { page, state } = await open(repository(), 'square.go');
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('h3').first().waitFor();
  await saved(page);
  const file = recordIn(state);
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([kept.place, kept.roots.map((r: { path: string }) => r.path), kept.panes.map((p: { target: { name: string } }) => p.target.name)], ['square.go', ['square.go'], ['Measure']]);

  // A pane on the history of some lines, as a page would have kept it: it comes back, and stays.
  kept.panes.push({ id: 'p9', root: 'square.go', from: kept.panes[0].id, width: 1, target: { kind: 'history', path: 'square.go', start: 3, end: 3, name: 'Square' } });
  writeFileSync(file, JSON.stringify(kept));
  await page.reload();
  await trip(page, 'Square history').getByRole('heading', { name: 'Changes, newest first' }).waitFor();
  assert.equal(await trip(page, 'Square history').getByText('Lines 3 to 3 of square.go at the merge base, followed back through edits and renames.').count(), 1);
  await page.locator('[data-place] [data-name="Square"]').first().click();
  await trip(page, 'Square').locator('[data-name-looked-up]').waitFor();
  await saved(page);
  const now = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(now.panes.map((p: { target: { kind: string } }) => p.target.kind), ['symbol', 'history', 'symbol']);

  // A record from a newer raven cannot be read: the page keeps its canvas to itself, and the record stays as it was.
  const newer = JSON.stringify({ ...now, version: 4 });
  writeFileSync(file, newer);
  await page.reload();
  await page.locator('[data-place] [data-line]').first().waitFor();
  assert.equal(await page.locator(TRIP).count(), 0);
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  await trip(page, 'Measure').locator('h3').first().waitFor();
  await saved(page);
  assert.equal(readFileSync(file, 'utf8'), newer);
  await page.close();
});

test("a copy of a review comes with its side trips; one its reader asks for that the copy cannot show goes again, with the reason", { skip }, async () => {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const engine = new ReviewEngine({ stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: offline });
  engines.push(engine);
  const change = await engine.open({ dir: repository(), base: 'base', head: 'HEAD', reviewId: 'r1' });
  const measure = { kind: 'symbol' as const, name: 'Measure', path: 'square.go', line: 6, side: 'new' as const, col: 8 };
  await engine.setCanvas(change.id, { format: 'raven.canvas', version: 1, mode: 'outline', place: 'square.go', focus: 'p1', roots: [{ path: 'square.go', width: 1 }], panes: [{ id: 'p1', root: 'square.go', from: 'home', width: 1, target: measure }] });
  const snapshot = await engine.snapshot(change.id, { title: 'Count the squares' });
  const file = join(scratch, 'shared.html');
  writeFileSync(file, snapshotHtml(snapshot, await buildScript({ entry: fileURLToPath(new URL('./web/viewer-agent.ts', import.meta.url)), runtime: 'redact' })));

  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(pathToFileURL(file).href);
  // Where its author left it: square.go, and Measure looked up from it, in focus.
  await trip(page, 'Measure').locator('h3').first().waitFor();
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), 'square.go');
  assert.equal(await focused(page), 'Measure');
  // A name its author never looked up: the pane opens, and goes again with the reason.
  await page.locator('[data-place] [data-name="Square"]').first().click();
  await said(page, 'This name was not looked up in the review that was shared, so there is nothing to show for it here.');
  await count(page, 1);
  assert.deepEqual(await names(page), ['Measure']);
  await page.close();
});
