/// <reference lib="dom" />
// UI smoke test: the real review app, served by `serve`, driven in headless Chrome against gram#8377.
// Opt-in: needs a throwaway gram clone (PASEO_REVIEW_GRAM, default /tmp/paseo-review-scratch/gram) and
// Chrome. Screenshots go to PASEO_REVIEW_SHOTS when set.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';

const GRAM = process.env.PASEO_REVIEW_GRAM ?? '/tmp/paseo-review-scratch/gram';
const CHROME = process.env.PASEO_REVIEW_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.PASEO_REVIEW_SHOTS;
const skip = !existsSync(join(GRAM, '.git')) ? `no gram clone at ${GRAM}` : !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const T = 'server/internal/tailnetgateway/';

process.env.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), 'paseo-review-ui-state-'));
let server: { url: string; close(): Promise<void> } | undefined;
let browser: Browser | undefined;
let page: Page;

const shot = async (name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const openFile = async (path: string) => {
  await page.click(`.fr[data-file="${path}"]`);
  await page.waitForSelector(`.p-home .fb[data-path="${path}"]`);
};

before(async () => {
  if (skip) return;
  const { serve } = await import('../src/serve.ts');
  // GitHub stays out of the test: pull request descriptions report that they could not be fetched.
  const gh = async () => { throw new Error('GitHub is not reached from tests'); };
  server = await serve({ dir: GRAM, base: '1343e575e4', title: 'feat: host private network ingresses on a tsnet tailnet gateway', port: 0, host: '127.0.0.1', engine: { gh } });
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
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
  await page.waitForSelector('.pane.trip:nth-of-type(4) .code');
  await page.click('.pane.trip:nth-of-type(4) .id[data-name="apply"]');
  await page.waitForFunction(() => document.querySelectorAll('.pane.trip').length === 3);
  const chips = await page.$$eval('.journey .chip', (els) => els.map((e) => e.textContent));
  assert.deepEqual(chips, ['certificate.go', 'decide', 'certificate.go:471', 'apply']);
  assert.equal(await page.$eval('.p-home', (el) => el.getBoundingClientRect().width), homeWidth, 'your place keeps its width');
  assert.ok(await page.$eval('.strip', (el) => el.scrollLeft > 0), 'the strip scrolled to the new pane');
  await page.waitForTimeout(400);
  await shot('02-trail');
  // Opening a place already on the trail goes there instead of opening it twice.
  await page.click('.pane.trip:nth-of-type(4) .id[data-name="decide"]');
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
  await page.waitForFunction(() => !/^0% viewed/.test(document.querySelector('.cap')!.textContent ?? ''));
  await page.keyboard.press('t');
  assert.equal(await page.textContent('.p-out .lt'), 'Files');
  assert.equal(await page.getAttribute('.fr.cur', 'data-file'), `${T}certificate.go`);
  assert.ok(await page.$eval(`.fr.cur`, (el) => el.classList.contains('done')));
  await page.keyboard.press('t');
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
  await page.click(`${fb} .origin button.link`);
  await page.waitForSelector('.pane.trip .sy-title');
  assert.equal(await page.textContent('.pane.trip .sy-title'), 'feat: add private ingress request boundary');
  assert.match(await page.textContent('.pane.trip .sy .sub') ?? '', /^Written by .+/);
  await page.waitForFunction(() => document.querySelector('.pane.trip .sec .muted')?.textContent?.startsWith('Could not fetch it'));
  const chips = await page.$$eval('.journey .chip', (els) => els.map((e) => e.textContent));
  assert.deepEqual(chips, ['attestation.go', '#5922', 'NewAttestationVerifier history']);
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
    await p.goto(server!.url);
    await p.waitForSelector('.p-home .seg-h');
    assert.deepEqual(await strip(), { side: 'anchored', out: 'open', cols: '1' });
    // A side trip slides your place away under the outline, which stays; the trip starts at its edge.
    await p.click('.p-home .code .id');
    await p.waitForFunction(() => document.querySelector('.strip')!.scrollLeft > 0);
    await p.waitForTimeout(800);
    assert.equal((await box('.p-out')).left, 0, 'the outline is pinned');
    assert.equal((await box('.pane.trip')).left, (await box('.p-out')).right, 'the trip lines up against the outline');
    // o folds it to a rail, the panes widen to two columns, and the choice is kept.
    await p.click('.pane.trip .pane-h');
    await p.keyboard.press('o');
    assert.deepEqual(await strip(), { side: 'anchored', out: 'closed', cols: '2' });
    assert.equal((await box('.p-out')).width, 40);
    await p.reload();
    await p.waitForSelector('.p-home .seg-h');
    assert.equal((await strip()).out, 'closed', 'remembered');
    // The hint is a pane wide: widening your place pushes it into the scroll area instead of squeezing it.
    await p.click('.p-home .pane-h .wbtn');
    assert.ok((await box('.ghost')).width >= 500, 'the hint keeps a pane width');
    await p.click('.p-out .rail');
    assert.equal((await strip()).out, 'open');
  } finally {
    await p.close();
  }
  // A narrow panel: the outline floats over the panes, moves none of them, and closes once a file is picked.
  const n = await browser!.newPage({ viewport: { width: 800, height: 800 } });
  try {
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

test('light theme renders', { skip }, async () => {
  const light = await browser!.newPage({ viewport: { width: 1280, height: 800 } });
  await light.goto(`${server!.url}?theme=light`);
  await light.waitForSelector('.p-home .seg-h');
  if (SHOTS) await light.screenshot({ path: join(SHOTS, '05-light.png') });
  await light.close();
});
