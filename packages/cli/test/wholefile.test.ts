/// <reference lib="dom" />
// A file as its diff or whole, and a pane's width, in a real browser on a small repository. The
// two controls stand in a pane's header as groups of buttons: Diff | File, and 1/2 | 2/3 | 1/1.
// Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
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
const scratch = mkdtempSync(join(tmpdir(), 'raven-whole-'));

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

// calc.go: 240 small functions, one a line, from line 3. The change rewrites every twelfth, so the
// diff is twenty changed lines far enough apart that the lines between them fold. Counted by hand:
//   every line   242 as it was, and 20 added: 262 rows
//   the diff     20 lines removed, 20 added, 3 kept on each side of a change: 157 rows, 20 folded runs
// note.go is new: its diff is all of it, and folds nothing.
const N = 240;
const CHANGED = 20;
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: N }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;
const ROWS = { whole: N + 2 + CHANGED, diff: 157, folds: 20 };

/** A page on that change, with a state folder of its own, at calc.go. */
async function open(): Promise<Page> {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false) });
  repo.git('branch', 'base');
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: 'Count by the thousand', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: async () => { throw new Error('offline'); } } });
  servers.push(served);
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.waitForSelector('.p-home .seg-h');
  await file(page, 'calc.go');
  return page;
}
/** A file's own pane on the canvas. */
const pane = (path: string) => `.plane .pane.p-home[data-root="${path}"]`;
const CALC = pane('calc.go');
/** Goes to a file, and waits until it is drawn with its line history: nothing moves after that. */
const file = async (page: Page, path: string) => {
  await page.click(`.fr[data-file="${path}"]`);
  await page.waitForSelector(`${pane(path)} .fb[data-path="${path}"] .ln`);
  if (path === 'calc.go') await page.waitForSelector(`${CALC} .fb .lane[data-sha]`);
};
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
/** What your place shows of its file: how many lines and folded runs, and how the lines are marked. */
const shown = (page: Page, path = 'calc.go') => page.$eval(pane(path), (home) => {
  const rows = [...home.querySelectorAll<HTMLElement>('.fb .ln')];
  const marks = (cls: string) => rows.filter((r) => r.classList.contains(cls)).map((r) => r.querySelector('.mk')!.textContent);
  return {
    rows: rows.length, folds: home.querySelectorAll('.fb .gap').length, units: home.querySelectorAll('.fb .seg-h').length,
    added: marks('add').length, removed: marks('remove').length,
    marks: [...new Set([...marks('add'), ...marks('remove'), ...marks('context')])].join(''),
    on: home.querySelector('.pane-h .vseg button.on')?.textContent, pressed: [...home.querySelectorAll('.pane-h .vseg button')].map((b) => b.getAttribute('aria-pressed')).join(),
  };
});
/** The first line of code in view under the file's header, and how far down the pane it stands. */
const top = (page: Page) => page.$eval(CALC, (home) => {
  const main = home.querySelector<HTMLElement>('.main')!;
  const edge = Math.max(main.getBoundingClientRect().top, home.querySelector('.fb-h')!.getBoundingClientRect().bottom);
  const row = [...home.querySelectorAll<HTMLElement>('.fb .ln')].find((r) => r.getBoundingClientRect().bottom > edge + 1)!;
  return { line: `${row.classList.contains('remove') ? '-' : ''}${row.dataset.n || row.dataset.o}`, y: Math.round(row.getBoundingClientRect().top - main.getBoundingClientRect().top), text: row.querySelector('.src')!.textContent };
});
/** Scrolls your place until the line with this number in the changed file is the first one in view. */
const scrollTo = (page: Page, line: number) => page.$eval(CALC, (home, n) => {
  const main = home.querySelector<HTMLElement>('.main')!;
  const row = home.querySelector<HTMLElement>(`.fb .ln[data-n="${n}"]:not(.remove)`)!;
  // Twice: the file's header moves up to the top of the view with the first scroll, and the line is then set under it.
  for (let pass = 0; pass < 2; pass++) {
    const edge = Math.max(main.getBoundingClientRect().top, home.querySelector('.fb-h')!.getBoundingClientRect().bottom);
    main.scrollTop += row.getBoundingClientRect().top - edge;
  }
}, line);

test('a file shows as its diff or whole, with the change still marked, and the reader keeps their place', { skip }, async () => {
  const page = await open();
  const show = (which: 'diff' | 'file') => page.click(`${CALC} .pane-h .vseg button[data-show="${which}"]`);

  // As it opens: the diff. The changed lines, three kept around each, and the rest folded away.
  assert.deepEqual(await shown(page), { rows: ROWS.diff, folds: ROWS.folds, units: CHANGED, added: CHANGED, removed: CHANGED, marks: '+−', on: 'Diff', pressed: 'true,false' });
  assert.deepEqual(await page.$$eval(`${CALC} .pane-h .vseg button`, (els) => els.map((b) => b.textContent)), ['Diff', 'File']);
  assert.equal(await page.getAttribute(`${CALC} .pane-h .vseg`, 'role'), 'group');
  await shot(page, 'whole-1-diff');

  // File: every line of it. Nothing is folded, and each changed line is marked as it was: the
  // removed lines stand before the ones that took their place, the units keep their headings.
  await show('file');
  assert.deepEqual(await shown(page), { rows: ROWS.whole, folds: 0, units: CHANGED, added: CHANGED, removed: CHANGED, marks: '+−', on: 'File', pressed: 'false,true' });
  // The reader had not scrolled, and still has not: the file begins at its first line.
  assert.deepEqual([await page.$eval(`${CALC} .main`, (el) => el.scrollTop), (await top(page)).line], [0, '1']);
  const around = await page.$$eval('.p-home .fb .ln', (els) => els.slice(11, 17).map((e) => `${e.querySelector('.mk')!.textContent || ' '} ${[...e.querySelectorAll('.gut')].map((g) => g.textContent || '·').join(' ')} ${e.className.replace('ln ', '')}`));
  assert.deepEqual(around, ['  12 12 context', '  13 13 context', '− 14 · remove', '+ · 14 add', '  15 15 context', '  16 16 context'], 'both gutters and the mark, on every line');
  await shot(page, 'whole-2-file');

  // The reader keeps their place. Line 31 is far from any change: at the top of the view in the
  // whole file, and folded away in the diff, where the next line that is shown takes its place.
  await scrollTo(page, 31);
  const was = await top(page);
  assert.deepEqual([was.line, was.text], ['31', fn(29)]);
  await show('diff');
  const folded = await top(page);
  assert.deepEqual([folded.line, folded.text, Math.abs(folded.y - was.y) <= 1], ['35', fn(33), true], `the next line shown, where the other stood: ${JSON.stringify([was, folded])}`);
  assert.equal((await shown(page)).rows, ROWS.diff);
  // And back: the same line, at the same height, with the file's other lines around it again.
  await show('file');
  const back = await top(page);
  assert.deepEqual([back.line, Math.abs(back.y - was.y) <= 1, (await shown(page)).rows], ['35', true, ROWS.whole]);

  // f does the same from the keyboard, which still belongs to the review after a button was pressed.
  await page.keyboard.press('f');
  await page.waitForFunction((n) => document.querySelectorAll('.p-home .fb .ln').length === n, ROWS.diff);
  assert.equal((await shown(page)).on, 'Diff');
  assert.equal((await top(page)).line, '35');
});

test('a folded run opens where its button was, and the pane says that it shows the whole file', { skip }, async () => {
  const page = await open();
  // The third folded run hides lines 30 to 34: five lines between the changes at 26 and 38.
  const gap = page.locator('.p-home .fb .gap').nth(2);
  assert.equal(await gap.textContent(), 'Show 5 unchanged lines');
  await gap.scrollIntoViewIfNeeded();
  const y = Math.round((await gap.boundingBox())!.y);
  await gap.click();
  await page.waitForFunction((n) => document.querySelectorAll('.p-home .fb .ln').length === n, ROWS.whole);
  const first = Math.round((await page.locator('.p-home .fb .ln[data-n="30"]:not(.remove)').boundingBox())!.y);
  assert.ok(Math.abs(first - y) <= 1, `line 30 stands where the button stood: ${first} and ${y}`);
  assert.deepEqual([(await shown(page)).on, (await shown(page)).folds], ['File', 0]);

  // That was asked of this file, not of the pane: the next file is its diff, and this one is still whole on return.
  await file(page, 'note.go');
  assert.equal((await shown(page, 'note.go')).on, 'Diff');
  // A new file's diff is all of it: the group says that both show the same.
  assert.equal(await page.getAttribute(`${pane('note.go')} .pane-h .vseg`, 'title'), 'Every line of this file is in the diff: both show the same');
  assert.equal(await page.getAttribute(`${pane('note.go')} .pane-h .vseg`, 'data-same'), '');
  await file(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows, await page.getAttribute(`${CALC} .pane-h .vseg`, 'data-same')], ['File', ROWS.whole, null]);
  // Diff folds it again.
  await page.click(`${CALC} .pane-h .vseg button[data-show="diff"]`);
  assert.deepEqual([(await shown(page)).on, (await shown(page)).folds], ['Diff', ROWS.folds]);
});

test('the choice stays with the pane as files pass through it, and is remembered for the next time', { skip }, async () => {
  const page = await open();
  await page.click(`${CALC} .pane-h .vseg button[data-show="file"]`);
  assert.equal((await shown(page)).rows, ROWS.whole);
  // Another file in the same pane, and back: still whole.
  await file(page, 'note.go');
  assert.equal((await shown(page, 'note.go')).on, 'File');
  await file(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows], ['File', ROWS.whole]);
  // A file opened beside it starts the same way: a side trip makes calc.go's pane one to keep, so note.go gets its own.
  await page.click('.p-home .fb .ln.add .id[data-name="f012"]');
  await page.waitForSelector('.pane.trip .sec h3');
  await file(page, 'note.go');
  assert.equal(await page.locator('.plane .pane.p-home').count(), 2);
  assert.equal((await shown(page, 'note.go')).on, 'File');

  // The browser remembers: the page opened again shows its files whole.
  await page.reload();
  await page.waitForSelector('.p-home .fb .ln');
  await file(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows], ['File', ROWS.whole]);
  // And Diff is remembered as well.
  await page.click(`${CALC} .pane-h .vseg button[data-show="diff"]`);
  await page.reload();
  await page.waitForSelector('.p-home .fb .ln');
  await file(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows], ['Diff', ROWS.diff]);
});

test('a pane has its three widths as a group of buttons, and w still goes through them', { skip }, async () => {
  const page = await open();
  const group = (pane: string) => page.$eval(`${pane} .pane-h .wseg`, (el) => ({
    role: el.getAttribute('role'), label: el.getAttribute('aria-label'),
    buttons: [...el.querySelectorAll('button')].map((b) => `${b.textContent}${b.classList.contains('on') ? '*' : ''}`).join(' | '),
    names: [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).join(', '),
    pressed: [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-pressed')).join(),
  }));
  const width = (pane: string) => page.$eval(pane, (el) => Math.round(el.getBoundingClientRect().width));
  const HOME = '.plane .pane.p-home';

  assert.deepEqual(await group(HOME), { role: 'group', label: 'Width of this pane', buttons: '1/2* | 2/3 | 1/1', names: 'Half the view, Two thirds of the view, The whole view', pressed: 'true,false,false' });
  const half = await width(HOME);
  await page.click(`${HOME} .pane-h .wseg button[data-w="2/3"]`);
  assert.equal((await group(HOME)).buttons, '1/2 | 2/3* | 1/1');
  const twoThirds = await width(HOME);
  await page.click(`${HOME} .pane-h .wseg button[data-w="1/1"]`);
  assert.deepEqual([(await group(HOME)).buttons, (await group(HOME)).pressed], ['1/2 | 2/3 | 1/1*', 'false,false,true']);
  const full = await width(HOME);
  assert.ok(half < twoThirds && twoThirds < full, `each is wider than the one before: ${half}, ${twoThirds}, ${full}`);
  assert.ok(Math.abs(twoThirds / half - 4 / 3) < 0.06, `two thirds of the view is a third more than half: ${half} and ${twoThirds}`);
  await shot(page, 'whole-3-full-width');
  // Straight to any of them, not only the next.
  await page.click(`${HOME} .pane-h .wseg button[data-w="1/2"]`);
  assert.deepEqual([(await group(HOME)).buttons, await width(HOME)], ['1/2* | 2/3 | 1/1', half]);
  // w goes through them, as before.
  await page.keyboard.press('w');
  assert.deepEqual([(await group(HOME)).buttons, await width(HOME)], ['1/2 | 2/3* | 1/1', twoThirds]);
  await page.keyboard.press('w');
  await page.keyboard.press('w');
  assert.equal((await group(HOME)).buttons, '1/2* | 2/3 | 1/1');

  // A side trip has the same group, and no Diff | File: it shows a name or a place, not a changed file.
  await page.click('.p-home .fb .ln.add .id[data-name="f012"]');
  await page.waitForSelector('.pane.trip .sec h3');
  const TRIP = '.plane .pane.trip';
  assert.equal(await page.locator(`${TRIP} .pane-h .vseg`).count(), 0);
  assert.equal((await group(TRIP)).buttons, '1/2* | 2/3 | 1/1');
  const tripHalf = await width(TRIP);
  await page.click(`${TRIP} .pane-h .wseg button[data-w="1/1"]`);
  assert.deepEqual([(await group(TRIP)).buttons, (await group(TRIP)).pressed, (await width(TRIP)) > tripHalf], ['1/2 | 2/3 | 1/1*', 'false,false,true', true]);
  await page.keyboard.press('w');
  assert.deepEqual([(await group(TRIP)).buttons, await width(TRIP)], ['1/2* | 2/3 | 1/1', tripHalf]);
  await shot(page, 'whole-4-trip');
  // The width is kept with the canvas, as it was: after a reload the trip is as wide as it was left.
  await page.click(`${TRIP} .pane-h .wseg button[data-w="2/3"]`);
  await page.waitForTimeout(1800); // the canvas is saved a moment after it changes
  await page.reload();
  await page.waitForSelector(`${TRIP} .sec h3`);
  assert.equal((await group(TRIP)).buttons, '1/2 | 2/3* | 1/1');
});
