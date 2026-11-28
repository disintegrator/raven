/// <reference lib="dom" />
// UI smoke test: the real review app, served by `serve`, driven in headless Chrome against gram#8377.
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

process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'raven-ui-state-'));
let server: { url: string; close(): Promise<void> } | undefined;
let browser: Browser | undefined;
let page: Page;

const shot = async (name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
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
  const post = async <T>(path: string, body: unknown) => (await fetch(new URL(path, server!.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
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
const openFile = async (path: string) => {
  await page.click(`.fr[data-file="${path}"]`);
  await page.waitForSelector(`.p-home .fb[data-path="${path}"]`);
};

before(async () => {
  if (skip) return;
  const { serve } = await import('../src/serve.ts');
  // GitHub stays out of the test: pull request descriptions report that they could not be fetched.
  const gh = async () => { throw new Error('GitHub is not reached from tests'); };
  // No language servers either: these tests are about the review itself, and gopls on gram takes
  // half a minute and 11 GiB. Lookups through a server are tested in lookups.test.ts.
  const { defaultSettings } = await import('@raven/core');
  const settings = defaultSettings(join(process.env.XDG_STATE_HOME!, 'config.toml'));
  settings.lsp.enabled = false;
  server = await serve({ dir: GRAM, base: '1343e575e4', title: 'feat: host private network ingresses on a tsnet tailnet gateway', port: 0, host: '127.0.0.1', engine: { gh, settings } });
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(server.url);
  await page.waitForSelector('.p-home .seg-h');
});
afterEach(async (t) => {
  if (SHOTS && page && (t as unknown as { passed?: boolean }).passed === false) await shot(`failed-${t.name.slice(0, 30).replace(/\W+/g, '-')}`);
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test('opens the change with the 17-file shelf and outline order', { skip }, async () => {
  const caption = await page.textContent('.cap');
  assert.match(caption ?? '', /0% viewed: 0 of 12,000 changed lines in 102 files/);
  assert.match(caption ?? '', /17 files skipped by rules \(1,620 lines\)/);
  assert.equal(await page.getAttribute('.fr.cur', 'data-file'), `${T}gateway.go`);
  await shot('01-open');
});

test('find reaches gateway.go:722 from the top', { skip }, async () => {
  // Keys belong to the panel only once it has focus, so they never take Paseo's own shortcuts.
  await page.click('.p-home .pane-h');
  await page.keyboard.press('/');
  await page.fill('.find input', 'failRegistration');
  await page.keyboard.press('Enter');
  const lines = [];
  for (let i = 0; i < 4; i++) {
    lines.push(Number(await page.getAttribute('.ln.hit', 'data-n')));
    await page.keyboard.press('Enter');
  }
  assert.ok(lines.includes(722), `hits: ${lines.join(', ')}`);
  await page.keyboard.press('Escape');
});

test('a side trip opens panes to the right without resizing the ones open', { skip }, async () => {
  await openFile(`${T}certificate.go`);
  const homeWidth = await page.$eval('.p-home', (el) => el.getBoundingClientRect().width);
  await page.click('.p-home .id[data-name="decide"]');
  await page.waitForSelector('.pane.trip .sec h3');
  assert.match(await page.textContent('.pane.trip .where') ?? '', /certificate\.go:188/);
  await page.click('.pane.trip button.loc[data-loc$="certificate.go:471"]');
  const place = page.locator('.pane.trip', { has: page.locator('.ttl2:text-is("certificate.go:471")') });
  await place.locator('.code').waitFor();
  await place.locator('.id[data-name="apply"]').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.pane.trip').length === 3);
  const chips = await page.$$eval('.journey .chip', (els) => els.map((e) => e.textContent));
  assert.deepEqual(chips, ['certificate.go', 'decide', 'certificate.go:471', 'apply']);
  assert.equal(await page.$eval('.p-home', (el) => el.getBoundingClientRect().width), homeWidth, 'your place keeps its width');
  assert.ok(await page.$eval('.strip', (el) => el.scrollLeft > 0), 'the strip scrolled to the new pane');
  await page.waitForTimeout(400);
  await shot('02-trail');
  // Opening a place already on the trail goes there instead of opening it twice.
  await place.locator('.id[data-name="decide"]').first().click();
  assert.equal(await page.$$eval('.pane.trip', (els) => els.length), 3);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('.strip')!.scrollLeft === 0);
});

test('comments sit under their line and count as unsent', { skip }, async () => {
  await page.hover('.p-home .ln[data-n="188"]');
  await page.click('.p-home .ln[data-n="188"] .cbtn');
  await page.fill('.composer textarea', 'What stops a renew loop when Renew keeps failing?');
  await page.click('.composer .btn.pri');
  await page.waitForSelector('.p-home .note');
  assert.equal(await page.textContent('.acts .btn:last-child .count'), '1');
  await shot('03-comment');
});

test('marking viewed moves progress, and the toggle keeps your place', { skip }, async () => {
  await page.click('.p-home .fb-h .vw');
  await page.waitForFunction(() => !(document.querySelector('.cap')!.textContent ?? '').startsWith('0% viewed'));
  await page.keyboard.press('t');
  assert.equal(await page.textContent('.p-out .lt'), 'Files');
  assert.equal(await page.getAttribute('.fr.cur', 'data-file'), `${T}certificate.go`);
  assert.ok(await page.$eval(`.fr.cur`, (el) => el.classList.contains('done')));
  await page.keyboard.press('t');
  // A viewed row keeps its layout: kind, name and counts stay on one line.
  const viewed = await page.$$eval('.p-out .fr.done, .p-out .dl.done', (els) => els.map((el) => getComputedStyle(el).flexDirection));
  assert.ok(viewed.length > 0, 'a viewed row in the outline');
  assert.deepEqual([...new Set(viewed)], ['row']);
});

test('the rules sheet lists rules and every skipped file with its reason', { skip }, async () => {
  await page.keyboard.press('r');
  await page.waitForSelector('.sheet .rt');
  const text = await page.textContent('.sheet');
  assert.match(text ?? '', /server\/gen\/\*\*/);
  assert.match(text ?? '', /File header: "Code generated by sqlc\. DO NOT EDIT\."/);
  await shot('04-rules');
  await page.keyboard.press('Escape');
});

test('existing lines name the pull request that last changed them, removed code included', { skip }, async () => {
  const A = 'server/internal/netingress/attestation.go';
  await openFile(A);
  const fb = `.p-home .fb[data-path="${A}"]`;
  await page.waitForSelector(`${fb} .origin`);
  assert.match(await page.textContent(`${fb} .origin`) ?? '', /^These removed lines were added in #5922 \(\d+ lines, .+: add private ingress request boundary\) and #5923 \(\d+ lines?\)\.$/);
  assert.ok(await page.$$eval(`${fb} .lane[data-sha]`, (els) => els.length > 50), 'unchanged and removed lines carry their commit');
  await shot('06-line-history');

  // A declaration's history opens as a pane, newest first, down to the change that created it.
  await page.click(`${fb} .seg-h:has(b:text-is("NewAttestationVerifier")) button.vw:text-is("History")`);
  await page.waitForSelector('.pane.trip .hist .hist-h button');
  const entries = await page.$$eval('.pane.trip .hist:not(.cur) .hist-h', (els) => els.map((e) => e.textContent ?? ''));
  assert.ok(entries.length >= 1 && /^#5922.*created/.test(entries.at(-1)!), entries.join(' | '));

  // The commit pane: subject, author and files from git; the pull request from GitHub, here unreachable.
  // It is a second trip from your place, so it starts a new line of inquiry on the lane below the history.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('.strip')!.scrollLeft === 0);
  await page.click(`${fb} .origin button.link`);
  const commit = page.locator('.pane.trip', { has: page.locator('.sy-title') });
  await commit.waitFor();
  assert.equal(await commit.locator('.sy-title').textContent(), 'feat: add private ingress request boundary');
  assert.match(await commit.locator('.sy .sub').first().textContent() ?? '', /^Written by .+/);
  await page.waitForFunction(() => [...document.querySelectorAll('.pane.trip .sec .muted')].some((e) => e.textContent?.startsWith('Could not fetch it')));
  const chips = await page.$$eval('.journey .chip', (els) => els.map((e) => e.textContent));
  assert.deepEqual(chips, ['attestation.go', '#5922']);
  // certificate.go was explored earlier, so attestation.go opened as a second tree beside it.
  assert.equal(await page.textContent('.journey .tally'), '3 lines of inquiry in 2 files');
  const top = (title: string) => page.locator('.plane .pane.trip', { has: page.locator(`.ttl2:text-is("${title}")`) }).evaluate((e) => (e.parentElement as HTMLElement).offsetTop);
  assert.ok(await top('#5922') > await top('NewAttestationVerifier history'), 'the commit is on a lane below the history');
  await page.keyboard.press('Escape');
});

test('the outline stays pinned while panes scroll, folds to a rail, and floats on a narrow panel', { skip }, async () => {
  // A laptop panel: the outline is anchored, and the space right of it holds one pane.
  const p = await browser!.newPage({ viewport: { width: 1210, height: 800 } });
  const strip = () => p.$eval('.strip', (s) => ({ side: (s as HTMLElement).dataset.side, out: (s as HTMLElement).dataset.out, cols: (s as HTMLElement).dataset.cols }));
  const box = (sel: string) => p.$eval(sel, (e) => {
    const r = e.getBoundingClientRect();
    const s = document.querySelector('.strip')!.getBoundingClientRect();
    return { left: Math.round(r.left - s.left), right: Math.round(r.right - s.left), width: Math.round(r.width) };
  });
  try {
    await clearCanvas();
    await p.goto(server!.url);
    await p.waitForSelector('.p-home .seg-h');
    assert.deepEqual(await strip(), { side: 'anchored', out: 'open', cols: '1' });
    // A side trip slides your place away under the outline, which stays; the trip starts at its edge.
    await p.click('.p-home .code .id');
    await p.waitForFunction(() => document.querySelector('.strip')!.scrollLeft > 0);
    await p.waitForTimeout(800);
    assert.equal((await box('.p-out')).left, 0, 'the outline is pinned');
    const [outline, yours, trip] = [await box('.p-out'), await box('.p-home'), await box('.pane.trip')];
    assert.equal(trip.right, 1210, 'the trip rests against the right edge of the view');
    assert.equal(trip.left, yours.right + 24, 'a gutter apart');
    assert.ok(Math.abs(yours.right - outline.right - (1210 - 280) * 0.1) <= 1, `a tenth of your place stays in sight: ${yours.right - outline.right}px`);
    // o folds it to a rail, the panes widen to two columns, and the choice is kept.
    await p.click('.pane.trip .pane-h');
    await p.keyboard.press('o');
    assert.deepEqual(await strip(), { side: 'anchored', out: 'closed', cols: '2' });
    assert.equal((await box('.p-out')).width, 40);
    await p.waitForTimeout(1800); // the canvas is saved a moment after it changes
    await p.reload();
    await p.waitForSelector('.p-home .seg-h');
    assert.equal((await strip()).out, 'closed', 'remembered');
    // The side trip is back too: the canvas is kept with the review, not with the page.
    await p.waitForSelector('.pane.trip .sy-name');
    assert.equal(await p.locator('.pane.trip').count(), 1);
    await p.click('.pane.trip .x');
    await p.waitForFunction(() => !document.querySelector('.pane.trip'));
    // The hint is a pane wide: widening your place pushes it into the scroll area instead of squeezing it.
    await p.click('.p-home .pane-h .wseg button[data-w="2/3"]');
    assert.ok((await box('.ghost')).width >= 500, 'the hint keeps a pane width');
    await p.click('.p-out .rail');
    assert.equal((await strip()).out, 'open');
  } finally {
    await p.close();
  }
  // A narrow panel: the outline floats over the panes, moves none of them, and closes once a file is picked.
  const n = await browser!.newPage({ viewport: { width: 800, height: 800 } });
  try {
    await clearCanvas();
    await n.goto(server!.url);
    await n.waitForSelector('.p-home .seg-h');
    const homeLeft = () => n.$eval('.p-home', (e) => Math.round(e.getBoundingClientRect().left));
    const before = await homeLeft();
    assert.equal(await n.$eval('.strip', (s) => (s as HTMLElement).dataset.side), 'floating');
    await n.click('.p-out .rail');
    assert.equal(await n.$eval('.strip', (s) => (s as HTMLElement).dataset.out), 'open');
    assert.equal(await homeLeft(), before, 'opening it moves no pane');
    await n.click('.p-out .fr');
    assert.equal(await n.$eval('.strip', (s) => (s as HTMLElement).dataset.out), 'closed');
  } finally {
    await n.close();
  }
});

test('side trips form a tree on the canvas: forks take lanes, origins stay in sight, the map shows and closes lines', { skip }, async () => {
  const p = await browser!.newPage({ viewport: { width: 1512, height: 900 } });
  // A pane's place on the plane is its wrapper's: as tall as the lanes it spans.
  const panes = () => p.$$eval('.plane .span > .pane.trip', (els) => els.map((e) => {
    const box = e.parentElement as HTMLElement;
    return { name: e.querySelector('.ttl2')?.textContent ?? '', left: box.offsetLeft, top: box.offsetTop, height: box.offsetHeight, focus: e.classList.contains('focus') };
  }));
  const names = async () => (await panes()).map((x) => x.name);
  const focused = async () => (await panes()).find((x) => x.focus)?.name;
  const chips = () => p.$$eval('.journey .chip', (els) => els.map((e) => e.textContent));
  const trip = (name: string) => p.locator('.plane .pane.trip', { has: p.locator(`.ttl2:text-is("${name}")`) });
  /** Where a pane shows in the canvas view, or null when none of it does. */
  const seen = (sel: ReturnType<typeof trip>) => sel.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const v = document.querySelector('.strip')!.getBoundingClientRect();
    const inset = document.querySelector('.p-out')!.getBoundingClientRect().right;
    const [l, rt] = [Math.max(r.left, inset), Math.min(r.right, v.right)];
    return rt > l && r.bottom > v.top && r.top < v.bottom ? { left: Math.round(l - v.left), right: Math.round(rt - v.left), top: Math.round(r.top - v.top), all: l === r.left && rt === r.right } : null;
  });
  /** Waits until the canvas has stopped gliding: the same scroll position on two reads, 200 ms apart. */
  const settled = async () => {
    const read = () => p.$eval('.strip', (s) => `${s.scrollLeft},${s.scrollTop}`);
    for (let was = await read(), tries = 0; tries < 30; tries++) {
      await p.waitForTimeout(200);
      const now = await read();
      if (now === was) return;
      was = now;
    }
  };
  try {
    await clearCanvas();
    await p.goto(server!.url);
    await p.waitForSelector('.p-home .seg-h');
    await p.click(`.fr[data-file="${T}certificate.go"]`);
    await p.waitForSelector(`.p-home .fb[data-path="${T}certificate.go"]`);
    // One line: decide, then its call site.
    await p.click('.p-home .id[data-name="decide"]');
    await trip('decide').locator('button.loc[data-loc$="certificate.go:471"]').click();
    await trip('certificate.go:471').locator('.code').waitFor();
    // Back in decide, another name: a fork, on the lane below, starting where the first line continued.
    await trip('decide').locator('.id[data-name="certState"]').first().click();
    await trip('certState').locator('.sy-name').waitFor();
    assert.deepEqual(await chips(), ['certificate.go', 'decide', 'certState']);
    // The fork is a lane down, yet the pane it came from is still beside it: decide spans both lanes.
    await settled();
    const [origin, fork] = [await seen(trip('decide')), await seen(trip('certState'))];
    assert.ok(origin?.all && fork?.all && origin.top === 0 && fork.top === 0, 'the fork and its origin are both wholly in view');
    assert.equal(fork!.left, origin!.right + 24, 'the fork sits a gutter right of the pane it came from');
    assert.equal(await seen(trip('certificate.go:471')), null, 'the other line is out of sight, a lane up');

    // And a third line straight from your place.
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.querySelector('.strip')!.scrollTop === 0 && document.querySelector('.strip')!.scrollLeft === 0);
    await p.click('.p-home .id[data-name="apply"]');
    await trip('apply').locator('.sy-name').waitFor();
    assert.equal(await p.textContent('.journey .tally'), '3 lines of inquiry');
    const at = Object.fromEntries((await panes()).map((x) => [x.name, x]));
    assert.equal(at['certificate.go:471']!.top, at.decide!.top, 'the first trip from a pane stays on its lane');
    assert.ok(at.certState!.top > at.decide!.top && at.apply!.top > at.certState!.top, 'each fork takes the next lane down');
    assert.equal(at.certState!.left, at['certificate.go:471']!.left, 'both trips from decide start beside it');
    assert.equal(at.apply!.left, at.decide!.left, 'both trips from your place start beside it');
    assert.ok(at.decide!.height > at.certState!.height * 2, 'decide spans the two lanes that grew from it');
    assert.equal(await p.$$eval('.links path', (els) => els.length), 4, 'a line joins each pane to the one it was opened from');
    assert.equal(await p.textContent('.p-home .forks'), '2 lines from here');

    // The wheel over code scrolls the code and leaves the canvas alone; over a pane's header it moves
    // the canvas, which settles on the next lane.
    const at00 = () => p.waitForFunction(() => document.querySelector('.strip')!.scrollTop === 0 && document.querySelector('.strip')!.scrollLeft === 0);
    await p.keyboard.press('Escape');
    await at00();
    const code = (await p.locator('.p-home .body').boundingBox())!;
    await p.mouse.move(code.x + 200, code.y + 300);
    await p.mouse.wheel(0, 600);
    await p.waitForFunction(() => document.querySelector('.p-home .body')!.scrollTop > 0);
    await p.waitForTimeout(500);
    assert.deepEqual(await p.$eval('.strip', (s) => [s.scrollLeft, s.scrollTop]), [0, 0], 'the canvas stays while code scrolls');
    const header = (await p.locator('.p-home .pane-h').boundingBox())!;
    await p.mouse.move(header.x + 200, header.y + 15);
    await p.mouse.wheel(0, 600);
    await p.waitForFunction((top) => Math.abs(document.querySelector('.strip')!.scrollTop - top) < 2, at.certState!.top);
    assert.deepEqual(await chips(), ['certificate.go', 'decide', 'certState'], 'the trail bar follows the lane in view');

    // The map: every pane in view at once. Clicking one returns to it at full size.
    await p.keyboard.press('m');
    const fits = await p.evaluate(() => {
      const view = document.querySelector('.strip')!.getBoundingClientRect();
      return [...document.querySelectorAll('.plane .span > .pane')].every((e) => {
        const r = e.getBoundingClientRect();
        return r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom;
      });
    });
    assert.ok(fits, 'the whole tree fits the view');
    assert.ok(Number(await p.$eval('.raven-root', (e) => getComputedStyle(e).getPropertyValue('--scale'))) < 0.7);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, '07-map.png') });
    await trip('certificate.go:471').locator('.shade').click();
    assert.equal(await p.$eval('.raven-root', (e) => e.classList.contains('map')), false);
    assert.deepEqual(await chips(), ['certificate.go', 'decide', 'certificate.go:471']);

    // J goes to the line below; h back to the pane both lines came from, without leaving that line.
    await p.keyboard.press('J');
    assert.equal(await focused(), 'certState');
    await p.keyboard.press('h');
    assert.equal(await focused(), 'decide');
    assert.deepEqual(await chips(), ['certificate.go', 'decide', 'certState']);

    // On the map, a pane's close button marks what would go: the pane alone, and with Shift held
    // everything opened from it too. Shift and a click close that whole sub-branch.
    await p.keyboard.press('m');
    const doomed = () => p.$$eval('.span.doomed .ttl2', (els) => els.map((e) => e.textContent));
    await trip('decide').locator('.shade-x').hover();
    assert.deepEqual(await doomed(), ['decide']);
    await p.keyboard.down('Shift');
    assert.deepEqual(await doomed(), ['decide', 'certificate.go:471', 'certState']);
    if (SHOTS) await p.screenshot({ path: join(SHOTS, '08-map-close.png') });
    await p.keyboard.up('Shift');
    assert.deepEqual(await doomed(), ['decide'], 'letting Shift go takes the marks back');
    await trip('decide').locator('.shade-x').click({ modifiers: ['Shift'] });
    assert.deepEqual(await names(), ['apply']);
    assert.match(await p.textContent('.toast') ?? '', /^Closed 3 panes/);
    assert.equal(await p.$eval('.raven-root', (e) => e.classList.contains('map')), true, 'the map stays open');
    assert.equal(await p.textContent('.journey .tally'), '1 line of inquiry');
    // And x, at full size, closes the focused pane.
    await trip('apply').locator('.shade').click();
    await p.keyboard.press('x');
    assert.deepEqual(await names(), []);
  } finally {
    await p.close();
  }
});

test('a file clicked in the outline starts its own tree and leaves the exploration under way alone', { skip }, async () => {
  const p = await browser!.newPage({ viewport: { width: 1512, height: 900 } });
  const file = (name: string) => p.click(`.p-out .fr[data-file="${T}${name}"]`);
  const place = () => p.getAttribute('.p-out .fr.cur', 'data-file');
  /** The files open on the canvas, top to bottom, with the lane each starts on. */
  const roots = () => p.$$eval('.plane .p-home', (els) => els.map((e) => {
    const view = document.querySelector('.strip')!.clientHeight + 24;
    return `${e.querySelector('.tag')!.textContent}: ${e.querySelector('.ttl2')!.textContent} on lane ${Math.round((e.parentElement as HTMLElement).offsetTop / view)}`;
  }));
  const trips = () => p.$$eval('.plane .pane.trip .ttl2', (els) => els.map((e) => e.textContent));
  const scrollTop = () => p.$eval('.strip', (s) => Math.round(s.scrollTop));
  try {
    await clearCanvas();
    await p.goto(server!.url);
    await p.waitForSelector('.p-home .seg-h');
    await file('certificate.go');
    await p.waitForSelector(`.p-home .fb[data-path="${T}certificate.go"]`);
    assert.deepEqual(await roots(), ['your place: certificate.go on lane 0'], 'a root nothing was opened from is reused');
    await p.click('.p-home .id[data-name="decide"]');
    await p.waitForSelector('.pane.trip .sy-name');

    // Another file: a second tree below. The first, and its side trip, stay.
    await file('gateway.go');
    await p.waitForSelector(`.p-home .fb[data-path="${T}gateway.go"]`);
    assert.deepEqual(await roots(), ['file: certificate.go on lane 0', 'your place: gateway.go on lane 1']);
    assert.deepEqual(await trips(), ['decide']);
    assert.equal(await place(), `${T}gateway.go`);
    await p.waitForFunction(() => document.querySelector('.strip')!.scrollTop > 0);
    assert.equal(await p.textContent('.journey .tally'), '1 line of inquiry in 2 files');
    // The keys still belong to the panel after a click in the outline.
    await p.keyboard.press('m');
    assert.equal(await p.$eval('.raven-root', (e) => e.classList.contains('map')), true);
    await p.keyboard.press('m');

    // Back to the first file: its tree is as it was, and no third root appears.
    await file('certificate.go');
    assert.deepEqual(await roots(), ['your place: certificate.go on lane 0', 'file: gateway.go on lane 1']);
    await p.waitForFunction(() => document.querySelector('.strip')!.scrollTop === 0);
    assert.ok(await p.isVisible('.p-home .fb[data-path$="certificate.go"] .seg-h'), 'it still shows its file');

    // From gateway.go, where nothing was opened, another file takes its root over.
    await file('gateway.go');
    await file('statestore.go');
    await p.waitForSelector(`.p-home .fb[data-path="${T}statestore.go"]`);
    assert.deepEqual(await roots(), ['file: certificate.go on lane 0', 'your place: statestore.go on lane 1']);

    // Working in a tree makes its file your place.
    await p.keyboard.press('Escape');
    const before = await scrollTop();
    await p.keyboard.press('K');
    await p.waitForFunction((y) => document.querySelector('.strip')!.scrollTop < y, before);
    assert.equal(await place(), `${T}certificate.go`);

    // The map closes a whole file's tree. Closing one elsewhere leaves your place where it is.
    await file('statestore.go');
    await p.keyboard.press('m');
    const closeOf = (name: string) => p.locator(`.plane .p-home[data-root$="${name}"] .shade-x`);
    await closeOf('certificate.go').hover();
    assert.deepEqual(await p.$$eval('.span.doomed .ttl2', (els) => els.map((e) => e.textContent)), ['certificate.go', 'decide']);
    await closeOf('certificate.go').click();
    assert.match(await p.textContent('.toast') ?? '', /^Closed certificate\.go and its 1 side trip\.$/);
    assert.deepEqual(await roots(), ['your place: statestore.go on lane 0']);
    assert.deepEqual(await trips(), []);
    // The last file stays: it is your place.
    await closeOf('statestore.go').click();
    assert.deepEqual(await roots(), ['your place: statestore.go on lane 0']);
    assert.match(await p.textContent('.toast') ?? '', /stays: it is your place\.$/);
  } finally {
    await p.close();
  }
});

test('light theme renders', { skip }, async () => {
  const light = await browser!.newPage({ viewport: { width: 1280, height: 800 } });
  await clearCanvas();
  await light.goto(`${server!.url}&theme=light`);
  await light.waitForSelector('.p-home .seg-h');
  if (SHOTS) await light.screenshot({ path: join(SHOTS, '05-light.png') });
  await light.close();
});
