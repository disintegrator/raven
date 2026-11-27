/// <reference lib="dom" />
// Closing side trips, in a real browser on a small repository: a close takes one pane and keeps what
// was opened from it; with Shift it takes everything opened from it too. Needs Chrome
// (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { defaultSettings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.RAVEN_TEST_SHOTS;
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-canvas-'));
const HINT = 'Close this pane (x). Hold Shift to close the panes opened from it too (Shift+x)';

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

/** A page on a change of two files, with a state folder of its own. */
async function open(): Promise<Page> {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': 'package app\n\nfunc Measure(n int) int {\n\treturn n\n}\n', 'square.go': 'package app\n\ntype Square struct{ side int }\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'square.go': 'package app\n\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(2)\n}\n', 'shape.go': 'package app\n\n// Measure gives n back.\nfunc Measure(n int) int {\n\treturn n\n}\n' });
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: 'Count the squares', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: async () => { throw new Error('offline'); } } });
  servers.push(served);
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.waitForSelector('.p-home .seg-h');
  await page.click('.fr[data-file="square.go"]');
  await page.waitForSelector('.p-home .fb[data-path="square.go"]');
  return page;
}

test('a close takes one pane and keeps what was opened from it; with Shift it takes that too', { skip }, async () => {
  const page = await open();
  const trip = (name: string) => page.locator('.plane .pane.trip', { has: page.locator(`.ttl2:text-is("${name}")`) });
  /** Every side trip: its name, where it hangs from, where its wrapper lies on the plane, and whether it has focus. */
  const trips = () => page.$$eval('.plane .span > .pane.trip', (els) => els.map((e) => {
    const box = e.parentElement as HTMLElement;
    return { name: e.querySelector('.ttl2')!.textContent!, from: e.querySelector('.pane-h .from')!.textContent!, left: box.offsetLeft, top: box.offsetTop, focus: e.classList.contains('focus') };
  }));
  const tree = async () => (await trips()).map((t) => `${t.name} ${t.from}`);
  const focused = async () => (await trips()).find((t) => t.focus)?.name ?? 'your place';
  const count = (n: number) => page.waitForFunction((want) => document.querySelectorAll('.plane .pane.trip').length === want, n);
  const shot = async (name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
  };

  // One line three panes long, and a fork from its first pane:
  //   square.go > Measure > shape.go:3 > n
  //                       > square.go:6
  await page.click('.p-home .id[data-name="Measure"]');
  await trip('Measure').locator('.sec h3').first().waitFor();
  await trip('Measure').locator('button.loc[data-loc="shape.go:3"]').click();
  await trip('shape.go:3').locator('.code').first().waitFor();
  await trip('shape.go:3').locator('.id[data-name="n"]').first().click();
  await trip('n').locator('.sy-name').waitFor();
  await trip('Measure').locator('button.loc[data-loc="square.go:6"]').click();
  await trip('square.go:6').locator('.code').first().waitFor();
  assert.deepEqual(await tree(), ['Measure from square.go', 'shape.go:3 from Measure', 'n from shape.go:3', 'square.go:6 from Measure']);
  const was = Object.fromEntries((await trips()).map((t) => [t.name, t]));
  assert.ok(was['square.go:6']!.top > was['shape.go:3']!.top && was.n!.top === was['shape.go:3']!.top, 'the fork is a lane below the line');
  assert.equal(await trip('shape.go:3').locator('.pane-h .x').getAttribute('title'), HINT);
  await shot('close-1-before');

  // The close button takes the pane in the middle of the line, and only that. What was opened from it
  // hangs from the pane before it, on the lane it had, one step in. It takes the focus the closed pane had.
  await trip('shape.go:3').locator('.pane-h .x').click();
  await count(3);
  assert.deepEqual(await tree(), ['Measure from square.go', 'n from Measure', 'square.go:6 from Measure']);
  const now = Object.fromEntries((await trips()).map((t) => [t.name, t]));
  assert.deepEqual([now.n!.top, now.n!.left], [was.n!.top, was['shape.go:3']!.left], 'n keeps its lane and stands where the closed pane stood');
  assert.deepEqual([now['square.go:6']!.top, now['square.go:6']!.left, now.Measure!.left], [was['square.go:6']!.top, was['square.go:6']!.left, was.Measure!.left], 'nothing else moved');
  assert.equal(await focused(), 'n');
  assert.equal(await page.$$eval('.links path', (els) => els.length), 3, 'a line joins each pane to the one it hangs from');
  assert.equal(await page.locator('.toast').count(), 0, 'closing at full size needs no announcement');
  await shot('close-2-one-closed');

  // The tree is kept as it is now: after a reload, n still hangs from Measure.
  await page.waitForTimeout(1800); // the canvas is saved a moment after it changes
  await page.reload();
  await page.waitForSelector('.p-home .seg-h');
  await count(3);
  assert.deepEqual(await tree(), ['Measure from square.go', 'n from Measure', 'square.go:6 from Measure']);

  // x does the same for the pane in focus. Measure goes; both lines now start at your place, and the
  // first of them has the focus.
  await trip('Measure').locator('.pane-h .ttl2').click();
  assert.equal(await focused(), 'Measure');
  await page.keyboard.press('x');
  await count(2);
  assert.deepEqual(await tree(), ['n from square.go', 'square.go:6 from square.go']);
  assert.equal(await focused(), 'n');

  // Shift and x take the pane in focus with everything opened from it. Caps Lock is not Shift: a
  // capital X typed with Shift up closes one pane.
  await trip('n').locator('button.loc').first().click();
  await count(3);
  const opened = (await trips()).find((t) => t.from === 'from n')!.name;
  await trip(opened).locator('.code, .pv').first().waitFor();
  await trip('n').locator('.pane-h .ttl2').click();
  await page.keyboard.press('X');
  await count(2);
  assert.deepEqual(await tree(), ['square.go:6 from square.go', `${opened} from square.go`], 'a capital X with Shift up closed n alone');
  await trip(opened).locator('.pane-h .x').click();
  await count(1);
  await trip('square.go:6').locator('.id[data-name="Square"]').first().click();
  await trip('Square').locator('.sy-name').waitFor();
  await trip('Square').locator('.id[data-name="side"]').first().click();
  await trip('side').locator('.sy-name').waitFor();
  await count(3);
  await trip('square.go:6').locator('.pane-h .ttl2').click();
  assert.equal(await focused(), 'square.go:6');
  await page.keyboard.press('Shift+X');
  await count(0);
  assert.equal(await focused(), 'your place');

  // Shift and the close button do the same: the pane, and the two opened one after the other from it.
  await page.click('.p-home .id[data-name="Measure"]');
  await trip('Measure').locator('.sec h3').first().waitFor();
  await trip('Measure').locator('button.loc[data-loc="shape.go:3"]').click();
  await trip('shape.go:3').locator('.id[data-name="n"]').first().click();
  await trip('n').locator('.sy-name').waitFor();
  await page.click('.p-home .id[data-name="Square"]');
  await trip('Square').locator('.sy-name').waitFor();
  assert.deepEqual(await tree(), ['Measure from square.go', 'shape.go:3 from Measure', 'n from shape.go:3', 'Square from square.go']);
  await trip('Measure').locator('.pane-h .x').click({ modifiers: ['Shift'] });
  await count(1);
  assert.deepEqual(await tree(), ['Square from square.go'], 'the other line from your place stays');
  await page.close();
});

test('on the map, a close button says what it left standing', { skip }, async () => {
  const page = await open();
  const trip = (name: string) => page.locator('.plane .pane.trip', { has: page.locator(`.ttl2:text-is("${name}")`) });
  const names = () => page.$$eval('.plane .pane.trip .ttl2', (els) => els.map((e) => e.textContent));
  const doomed = () => page.$$eval('.span.doomed .ttl2', (els) => els.map((e) => e.textContent));
  await page.click('.p-home .id[data-name="Measure"]');
  await trip('Measure').locator('.sec h3').first().waitFor();
  await trip('Measure').locator('button.loc[data-loc="shape.go:3"]').click();
  await trip('shape.go:3').locator('.code').first().waitFor();
  await trip('Measure').locator('button.loc[data-loc="square.go:6"]').click();
  await trip('square.go:6').locator('.code').first().waitFor();

  await page.keyboard.press('m');
  const close = trip('Measure').locator('.shade-x');
  assert.equal(await close.getAttribute('title'), HINT);
  await close.hover();
  assert.deepEqual(await doomed(), ['Measure'], 'the mark is on the one pane that would go');
  await page.keyboard.down('Shift');
  assert.deepEqual(await doomed(), ['Measure', 'shape.go:3', 'square.go:6']);
  await page.keyboard.up('Shift');
  await close.click();
  assert.deepEqual(await names(), ['shape.go:3', 'square.go:6']);
  assert.equal(await page.textContent('.toast'), 'Closed 1 pane. The 2 panes opened from it stay: hold Shift to close those too.');
  assert.deepEqual(await doomed(), [], 'no mark is left on what stayed');
  assert.equal(await page.$eval('.raven-root', (e) => e.classList.contains('map')), true, 'the map stays open');
  assert.equal(await page.textContent('.journey .tally'), '2 lines of inquiry');
  assert.deepEqual(await page.$$eval('.plane .pane.trip .pane-h .from', (els) => els.map((e) => e.textContent)), ['from square.go', 'from square.go']);

  // A pane nothing was opened from: one pane, said plainly.
  await trip('square.go:6').locator('.shade-x').click();
  assert.equal(await page.textContent('.toast'), 'Closed 1 pane.');
  assert.deepEqual(await names(), ['shape.go:3']);
  await page.close();
});
