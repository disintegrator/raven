/// <reference lib="dom" />
// Lookups in the real review app, in headless Chrome, with a scripted language server: the text-search
// answer shows at once, the server's answer takes its place, and the header and its sheet say how the
// servers stand. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultSettings, type EngineOptions, type Settings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.RAVEN_TEST_SHOTS;
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const FAKE = fileURLToPath(new URL('../../core/test/fake-lsp.mjs', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'raven-lookups-'));
process.env.XDG_STATE_HOME = join(scratch, 'state');

const SHAPE = 'package app\n\n// Shape is anything with an area.\ntype Shape interface {\n\tArea() int\n}\n\nfunc Measure(s Shape) int {\n\treturn s.Area()\n}\n';
const SQUARE = 'package app\n\n// Square implements Shape\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(Square{2}) + outside.NewScanner(1)\n}\n';

let repo: Fixture;
let browser: Browser | undefined;
const servers: Array<{ url: string; close(): Promise<void> }> = [];

/** A review of the fixture (or another repository) served with the given server settings, open in a new page. */
async function open(env: Record<string, string>, change: (s: Settings) => void = () => {}, dir = repo.dir, engine: EngineOptions = {}): Promise<Page> {
  const { serve } = await import('../src/serve.ts');
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp = { ...settings.lsp, environment: 'none', servers: [{ name: 'go', languages: ['go'], roots: ['go.mod'], commands: [[process.execPath, FAKE]], env, source: 'settings' }] };
  change(settings);
  const server = await serve({ dir, base: 'base', head: 'HEAD', port: 0, host: '127.0.0.1', engine: { ...engine, settings, gh: async () => { throw new Error('offline'); } } });
  servers.push(server);
  const page = await browser!.newPage({ viewport: { width: 1500, height: 950 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(server.url);
  await page.waitForSelector('.p-home .seg-h');
  return page;
}
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const tags = (page: Page) => page.$$eval('.pane.trip .sy-tags .tag', (els) => els.map((e) => e.textContent));

before(async () => {
  if (skip) return;
  repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': SHAPE, 'square.go': 'package app\n\ntype Square struct{ side int }\n', 'old.go': 'package app\n\nfunc legacy() int { return Measure(nil) }\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'square.go': SQUARE });
  const outside = join(scratch, 'go', '1.27.4', 'src', 'bufio');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'scan.go'), '// NewScanner returns a new Scanner.\nfunc NewScanner(r int) int {\n\treturn r\n}\n');
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close()));
});

test('the text-search answer shows at once and the language server\'s answer takes its place', { skip }, async () => {
  // The server takes a while to read the project, as gopls does on a large one.
  const page = await open({ FAKE_LSP_LOAD_MS: '4000', FAKE_LSP_OUTSIDE: join(scratch, 'go', '1.27.4', 'src', 'bufio', 'scan.go') });
  assert.match((await page.textContent('.btn.lk'))!, /Lookups\s*(loading go|text search|precise)/);
  await page.click('.p-home .id[data-name="Measure"]');
  await page.waitForSelector('.pane.trip .sy-name');
  // At once: the approximate answer, which says a server is being asked.
  const early = await tags(page);
  assert.equal(early[0], 'approximate: text search');
  assert.match(early[1]!, /^asking /);
  assert.match((await page.textContent('.pane.trip .box.info'))!, /Found by searching the text.*being asked/);
  await shot(page, 'lookups-1-asking');
  await page.waitForSelector('.pane.trip .sy-tags .tag.good', { timeout: 15_000 });
  assert.deepEqual(await tags(page), ['precise: fake-lsp 1.0', '1 definition', '2 references']);
  assert.equal(await page.textContent('.pane.trip .sig'), 'func Measure(n int) error');
  assert.equal(await page.textContent('.pane.trip .doc'), 'Measure does what its name says.');
  assert.equal(await page.locator('.pane.trip .box.info').count(), 0, 'a precise answer needs no caveat');
  assert.match((await page.textContent('.pane.trip .sec .where'))!, /shape\.go:8/);
  await shot(page, 'lookups-2-precise');
  // The header says so too, once the server has read the project.
  await page.waitForFunction(() => /precise/.test(document.querySelector('.btn.lk')?.textContent ?? ''), undefined, { timeout: 10_000 });

  // An interface: who implements it, grouped by what the review changed.
  await page.click('.pane.trip .pv .id[data-name="Shape"]');
  await page.waitForSelector('.pane.trip:has(.sy-name:text-is("Shape")) .sy-tags .tag.good');
  const shape = page.locator('.pane.trip:has(.sy-name:text-is("Shape"))');
  assert.deepEqual(await shape.locator('.sy-tags .tag').allTextContents(), ['precise: fake-lsp 1.0', '1 definition', '1 implementation', '2 references']);
  assert.match((await shape.locator('.sec:has(h3:text("Implementations"))').textContent())!, /Changed in this review1square\.go:3/);
  await shot(page, 'lookups-3-implementations');

  // A name from outside the repository: what it is part of, and its source, whose names are not links.
  await page.click('.p-home .id[data-name="NewScanner"]');
  const scanner = page.locator('.pane.trip:has(.sy-name:text-is("outside.NewScanner"))');
  await scanner.locator('.sy-tags .tag.good').waitFor();
  assert.deepEqual((await scanner.locator('.sy-tags .tag').allTextContents()).slice(0, 2), ['precise: fake-lsp 1.0', 'outside this repository']);
  assert.match((await scanner.locator('.sec .lead').first().textContent())!, /Defined in bufio, the Go standard library, outside this repository\./);
  assert.match((await scanner.locator('.sec .where').first().textContent())!, /bufio\/scan\.go:2.*on this machine/);
  assert.equal(await scanner.locator('.code.quiet .ln').count(), 4);
  assert.equal(await scanner.locator('.code.quiet .id').count(), 0);
  if (SHOTS) await scanner.screenshot({ path: join(SHOTS, 'lookups-4-outside.png') });
  await page.close();
});

test('the sheet says how each server stands and where the settings are', { skip }, async () => {
  const page = await open({}, (s) => { s.problems.push('lsp.colour is not a setting this version knows'); });
  await page.waitForFunction(() => /precise/.test(document.querySelector('.btn.lk')?.textContent ?? ''), undefined, { timeout: 10_000 });
  await page.click('.btn.lk');
  await page.waitForSelector('.sheet .srv .tag.good', { timeout: 10_000 });
  const row = await page.$$eval('.sheet .srv tr:nth-child(2) td', (tds) => tds.map((td) => td.textContent));
  assert.equal(row[0], 'gofake-lsp 1.0');
  assert.equal(row[1], 'go: 1 file here');
  assert.equal(row[2], 'ready');
  assert.match(row[4]!, new RegExp(`${basename(process.execPath)}.*for the whole repository`));
  const text = (await page.textContent('.sheet'))!;
  assert.match(text, /config\.toml does not exist yet, so the built-in settings are in use/);
  assert.match(text, /nothing in a repository under review can change which programs run/);
  assert.match(text, /Mistakes in the file.*lsp\.colour is not a setting this version knows/);
  await shot(page, 'lookups-5-sheet');
  await page.keyboard.press('Escape');
  await page.close();
});

test('with no server to ask, the pane says why and keeps the text-search answer', { skip }, async () => {
  const page = await open({}, (s) => { s.lsp.servers[0]!.commands = [['gopls-that-is-not-installed']]; });
  await page.click('.p-home .id[data-name="Measure"]');
  await page.waitForFunction(() => /was not found on the PATH/.test(document.querySelector('.pane.trip .box.info')?.textContent ?? ''), undefined, { timeout: 10_000 });
  assert.deepEqual((await tags(page))[0], 'approximate: text search');
  assert.equal(await page.locator('.pane.trip .tag.asking').count(), 0);
  assert.match((await page.textContent('.pane.trip .box.info'))!, /Found by searching the text.*gopls-that-is-not-installed was not found on the PATH\. Install it, or give a full path as command under \[lsp\.servers\.go\]/);
  await page.waitForFunction(() => /text search/.test(document.querySelector('.btn.lk')?.textContent ?? ''));
  await page.click('.btn.lk');
  await page.waitForSelector('.sheet .srv .why');
  assert.equal(await page.textContent('.sheet .srv tr:nth-child(2) td:nth-child(3)'), 'not installed');
  await shot(page, 'lookups-6-missing');
  await page.close();
});

test("a repository's own server is offered where it matters, and one answer turns lookups precise", { skip }, async () => {
  // A repository whose dependencies installed a language server; none is on the PATH.
  const own = fixture();
  own.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': SHAPE, 'square.go': 'package app\n\ntype Square struct{ side int }\n', '.gitignore': 'node_modules\n' });
  own.git('branch', 'base');
  own.commit('second', { 'square.go': SQUARE });
  mkdirSync(join(own.dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(own.dir, 'node_modules', '.bin', 'own-lsp'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}"\n`);
  chmodSync(join(own.dir, 'node_modules', '.bin', 'own-lsp'), 0o755);
  const page = await open({}, (s) => { s.lsp.servers[0]!.commands = [['own-lsp']]; }, own.dir, { lsp: { env: { PATH: '/usr/bin:/bin' } } });
  const header = (re: RegExp) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('.btn.lk')?.textContent ?? ''), re.source, { timeout: 15_000 });

  await page.click('.p-home .id[data-name="Measure"]');
  const pane = page.locator('.pane.trip:has(.sy-name:text-is("Measure"))');
  // Not run, not asked about in a dialog: the pane keeps its text-search answer and says what would help.
  await pane.locator('.box.info button').waitFor({ timeout: 10_000 });
  assert.equal((await pane.locator('.sy-tags .tag').allTextContents())[0], 'approximate: text search');
  assert.match((await pane.locator('.box.info').textContent())!, /This repository has its own own-lsp installed, which is not run until you allow this repository's own tools/);
  await header(/text search/);
  assert.match((await page.getAttribute('.btn.lk .tag', 'title'))!, /has its own own-lsp, which is not run until you allow it here/);

  // The way from the pane to the question.
  await pane.locator('.box.info button', { hasText: 'Decide in Lookups' }).click();
  const ask = page.locator('.sheet .box.ask');
  await ask.waitFor();
  const asked = (await ask.textContent())!;
  assert.match(asked, /This repository has its own own-lsp, and it has not been run\./);
  assert.match(asked, /a pull request can change which one gets installed/);
  assert.match(asked, /it holds in every worktree of .*, and is kept on this machine/);
  await shot(page, 'lookups-7-ask');

  // One answer: the server starts, the sheet says so, and the pane that was refused is answered.
  await ask.locator('button', { hasText: "Allow this repository's tools" }).click();
  await page.locator('.sheet button', { hasText: 'Stop allowing' }).waitFor({ timeout: 10_000 });
  assert.match((await page.textContent('.sheet'))!, /Allowed, in every worktree of /);
  assert.equal(await page.locator('.sheet .box.ask').count(), 0);
  await page.locator('.sheet .srv .tag.good').waitFor({ timeout: 15_000 });
  await shot(page, 'lookups-8-allowed');
  await page.keyboard.press('Escape');
  await pane.locator('.sy-tags .tag.good').waitFor({ timeout: 15_000 });
  assert.equal((await pane.locator('.sy-tags .tag').allTextContents())[0], 'precise: fake-lsp 1.0');
  await header(/precise/);

  // Taken back: the server stops, and the pane is back to the text search and the offer.
  await page.click('.btn.lk');
  await page.locator('.sheet button', { hasText: 'Stop allowing' }).click();
  await page.locator('.sheet .box.ask').waitFor({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await pane.locator('.box.info button').waitFor({ timeout: 15_000 });
  assert.equal((await pane.locator('.sy-tags .tag').allTextContents())[0], 'approximate: text search');
  await page.close();
});
