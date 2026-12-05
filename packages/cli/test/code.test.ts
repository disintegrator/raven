/// <reference lib="dom" />
// The code of the open file, in a real browser on the page the real server gives: the file as its diff or whole, the reader's place kept as it is
// drawn again, the units and their marks, find in file, the way on to the next file, and the unit
// the address names. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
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
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-code-'));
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

// A long file. calc.go: 240 small functions, one a line, from line 3. The change rewrites every
// twelfth, so the diff is twenty changed lines far enough apart that the lines between them fold.
// Counted by hand:
//   every line   242 as it was, and 20 added: 262 rows
//   the diff     20 lines removed, 20 added, 3 kept on each side of a change: 157 rows, 20 folded runs
// note.go is new: its diff is all of it, and folds nothing.
const N = 240;
const CHANGED = 20;
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: N }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;
const ROWS = { whole: N + 2 + CHANGED, diff: 157, folds: 20 };
const long = () => {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false) });
  repo.git('branch', 'base');
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  return repo.dir;
};

// A small change, as in app.test.ts:
//   server/calc.go       +4 −2   three units (One, Two, Three)
//   server/calc_test.go  +2
//   web/app.ts           +1
//   web/note.md          +1      new
//   package-lock.json    +1 −1   skipped: a lockfile
// Ten changed lines in four shown files.
const small = () => {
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
  return repo.dir;
};

/** The page of a change, as the server gives it, with the open file's code drawn. `more` goes on the end of its address. */
async function open(dir: string, more = ''): Promise<Page> {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: async () => { throw new Error('offline'); } } });
  servers.push(served);
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url + more);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator('[data-place] [data-line]').first().waitFor();
  return page;
}

const inAddress = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
const arrive = (page: Page, path: string) => page.locator(`[data-place="${path}"] [data-line]`).first().waitFor();
const goTo = async (page: Page, path: string) => {
  await page.locator(`a[data-file="${path}"]`).click();
  await arrive(page, path);
};
const choice = (page: Page) => page.getByRole('radiogroup', { name: 'How much of the file is shown' });
const show = (page: Page, which: 'Diff' | 'File') => choice(page).getByRole('radio', { name: which }).click();
const rowCount = (page: Page, n: number) => page.waitForFunction((count) => document.querySelectorAll('[data-place] [data-line]').length === count, n);

/** What the open file shows: how many lines, folded runs and unit headings, how the lines are marked, and which of Diff and File is chosen. */
const shown = (page: Page) =>
  page.$eval('[data-place]', (place) => {
    const rows = [...place.querySelectorAll<HTMLElement>('[data-line]')];
    const marks = (type: string) => rows.filter((r) => r.dataset.line === type).map((r) => r.children[r.children.length - 2]!.textContent);
    const radios = [...place.querySelectorAll('[role="radiogroup"][aria-label="How much of the file is shown"] [role="radio"]')];
    return {
      rows: rows.length, folds: place.querySelectorAll('[data-gap]').length, units: place.querySelectorAll('[data-unit-head]').length,
      added: marks('add').length, removed: marks('remove').length,
      marks: [...new Set([...marks('add'), ...marks('remove'), ...marks('context')])].join(''),
      on: radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent, checked: radios.map((r) => r.getAttribute('aria-checked')).join(),
    };
  });
/** The first line of code in view under the file's header, and how far down the pane it stands. */
const top = (page: Page) =>
  page.$eval('[data-place-body]', (body) => {
    const edge = Math.max(body.getBoundingClientRect().top, body.querySelector('[data-file-head]')!.getBoundingClientRect().bottom);
    const row = [...body.querySelectorAll<HTMLElement>('[data-line]')].find((r) => r.getBoundingClientRect().bottom > edge + 1)!;
    return { line: `${row.dataset.line === 'remove' ? '-' : ''}${row.dataset.n || row.dataset.o}`, y: Math.round(row.getBoundingClientRect().top - body.getBoundingClientRect().top), text: row.lastElementChild!.textContent };
  });
/** Scrolls the code until the line with this number in the changed file is the first one in view. */
const scrollTo = (page: Page, line: number) =>
  page.$eval(
    '[data-place-body]',
    (body, n) => {
      const row = body.querySelector<HTMLElement>(`[data-line][data-n="${n}"]:not([data-line="remove"])`)!;
      // Twice: the file's header moves up to the top of the view with the first scroll, and the line is then set under it.
      for (let pass = 0; pass < 2; pass++) {
        const edge = Math.max(body.getBoundingClientRect().top, body.querySelector('[data-file-head]')!.getBoundingClientRect().bottom);
        body.scrollTop += row.getBoundingClientRect().top - edge;
      }
    },
    line,
  );
/** Whether an element stands inside the part of the code in view. */
const inView = (page: Page, selector: string) =>
  page.$eval(selector, (el) => {
    const body = el.closest('[data-place-body]')!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return box.top >= body.top - 1 && box.bottom <= body.bottom + 1;
  });

test('a file shows as its diff or whole, with the change still marked, and the reader keeps their place', { skip }, async () => {
  const page = await open(long());
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), 'calc.go');

  // As it opens: the diff. The changed lines, three kept around each, and the rest folded away.
  assert.deepEqual(await shown(page), { rows: ROWS.diff, folds: ROWS.folds, units: CHANGED, added: CHANGED, removed: CHANGED, marks: '+−', on: 'Focus', checked: 'true,false,false' });
  assert.deepEqual(await choice(page).getByRole('radio').allTextContents(), ['Focus', 'Diff', 'File']);
  assert.equal(inAddress(page, 'view'), null);

  // File: every line of it. Nothing is folded, and each changed line is marked as it was: the
  // removed lines stand before the ones that took their place, the units keep their headings.
  await show(page, 'File');
  await rowCount(page, ROWS.whole);
  assert.deepEqual(await shown(page), { rows: ROWS.whole, folds: 0, units: CHANGED, added: CHANGED, removed: CHANGED, marks: '+−', on: 'File', checked: 'false,false,true' });
  await page.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'file');
  // The reader had not scrolled, and still has not: the file begins at its first line.
  assert.deepEqual([await page.$eval('[data-place-body]', (el) => el.scrollTop), (await top(page)).line], [0, '1']);
  const around = await page.$$eval('[data-place] [data-line]', (els) =>
    els.slice(11, 17).map((e) => {
      // The + for a comment stands over the gutters, and is none of them, and nor is the history lane at its left.
      const cells = [...e.children].filter((c) => !c.matches('[data-comment-line], [data-lane]'));
      return `${cells.at(-2)!.textContent || ' '} ${cells.slice(0, -2).map((g) => g.textContent || '·').join(' ')} ${(e as HTMLElement).dataset.line}`;
    }),
  );
  assert.deepEqual(around, ['  12 12 context', '  13 13 context', '− 14 · remove', '+ · 14 add', '  15 15 context', '  16 16 context'], 'both gutters and the mark, on every line');

  // The reader keeps their place. Line 31 is far from any change: at the top of the view in the
  // whole file, and folded away in the diff, where the next line that is shown takes its place.
  await scrollTo(page, 31);
  const was = await top(page);
  assert.deepEqual([was.line, was.text], ['31', fn(29)]);
  await show(page, 'Diff');
  await rowCount(page, ROWS.diff);
  const folded = await top(page);
  assert.deepEqual([folded.line, folded.text, Math.abs(folded.y - was.y) <= 1], ['35', fn(33), true], `the next line shown, where the other stood: ${JSON.stringify([was, folded])}`);
  // The reviewer's choice is in the address, Diff too: it stands over the view the review opens in.
  await page.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'diff');
  // And back: the same line, at the same height, with the file's other lines around it again.
  await show(page, 'File');
  await rowCount(page, ROWS.whole);
  const back = await top(page);
  assert.deepEqual([back.line, Math.abs(back.y - was.y) <= 1], ['35', true]);

  // f goes back from the whole file to the view the review opens in (Focus) from the keyboard, which
  // still belongs to the review after a choice was clicked. Nothing is folded here: it shows the diff.
  await page.keyboard.press('f');
  await rowCount(page, ROWS.diff);
  assert.equal((await shown(page)).on, 'Focus');
  assert.equal((await top(page)).line, '35');
});

test('a folded run opens where its button was, and the pane says that it shows the whole file', { skip }, async () => {
  const page = await open(long());
  // The third folded run hides lines 30 to 34: five lines between the changes at 26 and 38.
  const gap = page.locator('[data-place] [data-gap]').nth(2);
  assert.equal(await gap.textContent(), 'Show 5 unchanged lines');
  assert.equal(await gap.getAttribute('title'), 'Shows the whole file');
  await gap.scrollIntoViewIfNeeded();
  const y = Math.round((await gap.boundingBox())!.y);
  await gap.click();
  await rowCount(page, ROWS.whole);
  const first = Math.round((await page.locator('[data-place] [data-line][data-n="30"]:not([data-line="remove"])').boundingBox())!.y);
  assert.ok(Math.abs(first - y) <= 1, `line 30 stands where the button stood: ${first} and ${y}`);
  assert.deepEqual([(await shown(page)).on, (await shown(page)).folds], ['File', 0]);
  // That was asked of this file, not of every file: the address still says the diff.
  assert.equal(inAddress(page, 'view'), null);
  // The keys still work, though the button pressed is gone.
  await page.keyboard.press('j');
  await arrive(page, 'note.go');

  // The next file opens in Focus. A new file's diff is all of it and nothing is folded: the choice says that all show the same.
  assert.equal((await shown(page)).on, 'Focus');
  const same = page.locator('[data-shown-same]');
  assert.equal(await same.getAttribute('title'), 'Nothing of this file is folded: every view shows the same');
  // And calc.go is still whole on return.
  await goTo(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows, await same.count()], ['File', ROWS.whole, 0]);
  // Diff folds it again.
  await show(page, 'Diff');
  await rowCount(page, ROWS.diff);
  assert.deepEqual([(await shown(page)).on, (await shown(page)).folds], ['Diff', ROWS.folds]);
});

test('the choice is in the address: it stays as files pass, and a reload comes back to it', { skip }, async () => {
  const page = await open(long());
  await show(page, 'File');
  await rowCount(page, ROWS.whole);
  // Another file, and back: still whole.
  await goTo(page, 'note.go');
  assert.equal((await shown(page)).on, 'File');
  await goTo(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows], ['File', ROWS.whole]);
  assert.equal(inAddress(page, 'view'), 'file');

  await page.reload();
  await arrive(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows], ['File', ROWS.whole]);
  // Every choice is written out, the diff too: the view the review opens in may be another (decision 0016).
  await show(page, 'Diff');
  await page.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'diff');
  await page.reload();
  await arrive(page, 'calc.go');
  assert.deepEqual([(await shown(page)).on, (await shown(page)).rows], ['Diff', ROWS.diff]);
});

test('each unit has its heading where it begins, and is marked as viewed by its own button', { skip }, async () => {
  const page = await open(small());
  const heads = page.locator('[data-place] [data-unit-head]');
  assert.deepEqual(await heads.evaluateAll((els) => els.map((e) => e.textContent)), ['funcOne+1−1HistoryMark viewed', 'funcTwo+2−1HistoryMark viewed', 'funcThree+1Mark viewed']);
  const head = (name: string) => page.locator(`[data-unit-head="server/calc.go#${name}"]`);
  const fileButton = page.locator('[data-file-head]').getByRole('button');
  assert.equal(await fileButton.textContent(), 'Mark file viewed');

  await head('One').getByRole('button', { name: 'Mark viewed' }).click();
  const one = head('One').getByRole('button', { name: 'Viewed', exact: true });
  await one.waitFor();
  assert.equal(await one.getAttribute('aria-pressed'), 'true');
  await page.getByText('20% viewed: 2 of 10 changed lines in 4 files').waitFor();
  assert.equal(await fileButton.textContent(), 'Mark file viewed');

  // Every unit viewed is the file viewed.
  await head('Two').getByRole('button', { name: 'Mark viewed' }).click();
  await head('Three').getByRole('button', { name: 'Mark viewed' }).click();
  await page.getByText('60% viewed: 6 of 10 changed lines in 4 files').waitFor();
  assert.equal(await fileButton.textContent(), 'Viewed');

  // A unit's button takes its mark back, and the file is no longer viewed.
  await one.click();
  await page.getByText('40% viewed: 4 of 10 changed lines in 4 files').waitFor();
  assert.equal(await fileButton.textContent(), 'Mark file viewed');
  assert.equal(await head('One').getByRole('button', { name: /viewed/i }).textContent(), 'Mark viewed');
});

test('find in file: / opens it, Enter and the buttons go from one line found to the next, Escape closes', { skip }, async () => {
  const page = await open(small());
  await page.locator('.raven-root').focus();
  await page.keyboard.press('/');
  const field = page.getByRole('textbox', { name: 'Find in this file' });
  await field.waitFor();
  assert.equal(await field.evaluate((el) => el === document.activeElement), true, 'the field has the focus');
  const bar = page.getByRole('search', { name: 'Find in this file' });
  const hit = () => page.$eval('[data-place] [data-hit]', (el) => `${(el as HTMLElement).dataset.line} ${(el as HTMLElement).dataset.o ?? ''}:${(el as HTMLElement).dataset.n ?? ''}`);

  // Typed keys are the field's: j does not go to the next file.
  await page.keyboard.type('Return');
  assert.equal(await field.inputValue(), 'Return');
  await page.keyboard.press('Enter');
  // Five lines have it, whatever the case: the two as they were, and three as they are.
  await bar.getByText('1 of 5').waitFor();
  assert.equal(await hit(), 'remove 3:');
  await page.keyboard.press('Enter');
  await bar.getByText('2 of 5').waitFor();
  assert.equal(await hit(), 'add :3');
  await page.keyboard.press('Shift+Enter');
  await bar.getByText('1 of 5').waitFor();
  // Round from the first to the last.
  await bar.getByRole('button', { name: 'Previous' }).click();
  await bar.getByText('5 of 5').waitFor();
  assert.equal(await hit(), 'add :7');
  await bar.getByRole('button', { name: 'Next' }).click();
  await bar.getByText('1 of 5').waitFor();

  await field.fill('nowhere');
  await field.press('Enter');
  await bar.getByText('No matches').waitFor();
  assert.equal(await page.locator('[data-place] [data-hit]').count(), 0);

  await field.press('Escape');
  await bar.waitFor({ state: 'detached' });
  // The keys are the review's again.
  await page.keyboard.press('j');
  await arrive(page, 'server/calc_test.go');
  // Find is still open in the next file when it was left open; the close button closes it.
  await page.keyboard.press('/');
  await bar.waitFor();
  assert.equal(await field.inputValue(), '');
  await bar.getByRole('button', { name: 'Close find' }).click();
  await bar.waitFor({ state: 'detached' });
});

test('find goes into the folded lines: the file is shown whole, with the line found in view', { skip }, async () => {
  const page = await open(long());
  await page.locator('.raven-root').focus();
  await page.keyboard.press('/');
  await page.keyboard.type('f200');
  await page.keyboard.press('Enter');
  await page.getByRole('search').getByText('1 of 1').waitFor();
  await rowCount(page, ROWS.whole);
  assert.equal((await shown(page)).on, 'File');
  assert.equal(await page.$eval('[data-place] [data-hit]', (el) => (el as HTMLElement).dataset.n), '202');
  assert.equal(await inView(page, '[data-place] [data-hit]'), true);
  // Asked of this file only: the address still says the diff.
  assert.equal(inAddress(page, 'view'), null);
});

test('under the code: where the file is in the order, and the way on to the next', { skip }, async () => {
  const page = await open(small());
  await page.getByText('File 1 of 4, in outline order').waitFor();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await arrive(page, 'server/calc_test.go');
  await page.getByText('File 2 of 4, in outline order').waitFor();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await arrive(page, 'server/calc.go');
  // The first file has none before it.
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  assert.equal(await page.locator('[data-place]').getAttribute('data-place'), 'server/calc.go');

  await page.getByRole('button', { name: 'Mark viewed and continue' }).click();
  await arrive(page, 'server/calc_test.go');
  await page.getByText('60% viewed: 6 of 10 changed lines in 4 files').waitFor();
  await page.getByText('j and k move, v marks, h and l walk the trail').waitFor();

  // Listed by path, the order says so.
  await page.getByRole('radio', { name: 'Files' }).click();
  await page.getByText('File 1 of 4, in path order').waitFor();
});

test('the unit the address names is marked and scrolled to, and so is one picked in the outline', { skip }, async () => {
  const page = await open(long(), '&unit=calc.go%23f228');
  const head = (name: string) => `[data-unit-head="calc.go#${name}"]`;
  await page.locator(head('f228')).waitFor();
  assert.equal(await page.locator(head('f228')).getAttribute('aria-current'), 'location');
  assert.equal(await inView(page, head('f228')), true);
  assert.equal(await inView(page, head('f012')), false);
  assert.equal(await page.locator('[data-unit-head][aria-current]').count(), 1);

  await page.locator('a[data-unit="calc.go#f012"]').click();
  await page.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-current') === 'location', head('f012'));
  assert.equal(inAddress(page, 'unit'), 'calc.go#f012');
  // It glides there.
  await page.waitForFunction((sel) => {
    const el = document.querySelector(sel)!;
    const body = el.closest('[data-place-body]')!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return box.top >= body.top - 1 && box.bottom <= body.bottom + 1;
  }, head('f012'));
  assert.equal(await page.locator(head('f228')).getAttribute('aria-current'), null);

  // The unit stays in focus as the file is shown whole.
  await show(page, 'File');
  await rowCount(page, ROWS.whole);
  assert.equal(await page.locator(head('f012')).getAttribute('aria-current'), 'location');
});
