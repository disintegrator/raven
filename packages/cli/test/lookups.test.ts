/// <reference lib="dom" />
// Lookups in side trips, in a real browser with a scripted language server, on the page the real
// server gives: the text-search answer shows at once, the server's answer takes its place, and a
// pane says why when no server answers. Needs Chrome
// (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultSettings, type EngineOptions, type Settings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const FAKE = fileURLToPath(new URL('../../core/test/fake-lsp.mjs', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-lookups-'));
const offline = async () => { throw new Error('offline'); };

const SHAPE = 'package app\n\n// Shape is anything with an area.\ntype Shape interface {\n\tArea() int\n}\n\nfunc Measure(s Shape) int {\n\treturn s.Area()\n}\n';
const SQUARE = 'package app\n\n// Square implements Shape\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(Square{2}) + outside.NewScanner(1)\n}\n';

let repo: Fixture;
let browser: Browser | undefined;
const servers: Served[] = [];
const xdg = process.env.XDG_STATE_HOME;

before(async () => {
  // What is kept on this machine (the answer about a repository's own tools) is kept on one of the test's own.
  process.env.XDG_STATE_HOME = join(scratch, 'state');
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
  if (xdg === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = xdg;
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

/** A review of the fixture (or another repository) served with the given server settings, open in a new page. */
async function open(env: Record<string, string>, change: (s: Settings) => void = () => {}, dir = repo.dir, engine: EngineOptions = {}): Promise<Page> {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp = { ...settings.lsp, environment: 'none', servers: [{ name: 'go', languages: ['go'], roots: ['go.mod'], commands: [[process.execPath, FAKE]], env, source: 'settings' }] };
  change(settings);
  const served = await serve({ dir, base: 'base', head: 'HEAD', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'kept-')), ...engine, settings, gh: offline } });
  servers.push(served);
  const page = await browser!.newPage({ viewport: { width: 1500, height: 950 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.locator('[data-place] [data-line]').first().waitFor();
  return page;
}

const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (page: Page, name: string) => page.locator(TRIP, { has: page.locator(`[data-name-looked-up]:text-is("${name}")`) });
const tags = (pane: ReturnType<Page['locator']>) => pane.locator('[data-tags] > *').allTextContents();
const lookups = (page: Page) => page.getByRole('button', { name: /^Lookups/ });
const lookupsSay = (page: Page, re: RegExp) => lookups(page).filter({ hasText: re }).waitFor({ timeout: 15_000 });

test("the text-search answer shows at once and the language server's answer takes its place", { skip }, async () => {
  // The server takes a while to read the project, as gopls does on a large one.
  const page = await open({ FAKE_LSP_LOAD_MS: '4000', FAKE_LSP_OUTSIDE: join(scratch, 'go', '1.27.4', 'src', 'bufio', 'scan.go') });
  assert.match(await lookups(page).innerText(), /Lookups\s*(loading go|text search|precise)/);
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  const measure = trip(page, 'Measure');
  await measure.waitFor();
  // At once: the approximate answer, which says a server is being asked.
  const early = await tags(measure);
  assert.equal(early[0], 'approximate: text search');
  assert.match(early[1]!, /^asking /);
  assert.match((await measure.locator('[data-info]').textContent())!, /Found by searching the text.*being asked/);
  await measure.getByText('precise: fake-lsp 1.0').waitFor({ timeout: 15_000 });
  assert.deepEqual(await tags(measure), ['precise: fake-lsp 1.0', '1 definition', '2 references']);
  assert.equal(await measure.getByLabel('Declaration').textContent(), 'func Measure(n int) error');
  assert.equal(await measure.locator('[data-doc]').textContent(), 'Measure does what its name says.');
  assert.equal(await measure.locator('[data-info]').count(), 0, 'a precise answer needs no caveat');
  assert.match((await measure.locator('[data-section="Definition"] [data-where]').first().textContent())!, /shape\.go:8/);
  // The header says so too, once the server has read the project.
  await lookupsSay(page, /precise/);

  // An interface: who implements it, grouped by what the review changed.
  await measure.locator('[data-name="Shape"]').first().click();
  const shape = trip(page, 'Shape');
  await shape.getByText('precise: fake-lsp 1.0').waitFor({ timeout: 15_000 });
  assert.deepEqual(await tags(shape), ['precise: fake-lsp 1.0', '1 definition', '1 implementation', '2 references']);
  assert.match((await shape.locator('[data-section="Implementations"]').textContent())!, /Changed in this review1square\.go:3/);

  // A name from outside the repository: what it is part of, and its source, whose names are not links.
  await page.locator('[data-place] [data-name="NewScanner"]').first().click();
  const scanner = trip(page, 'outside.NewScanner');
  await scanner.getByText('precise: fake-lsp 1.0').waitFor({ timeout: 15_000 });
  assert.deepEqual((await tags(scanner)).slice(0, 2), ['precise: fake-lsp 1.0', 'outside this repository']);
  assert.match((await scanner.locator('[data-lead]').first().textContent())!, /Defined in bufio, the Go standard library, outside this repository\./);
  assert.match((await scanner.locator('[data-section="Definition"] [data-where]').first().textContent())!, /bufio\/scan\.go:2.*on this machine/);
  assert.equal(await scanner.locator('[data-quiet] [data-line]').count(), 4);
  assert.equal(await scanner.locator('[data-quiet] [data-name]').count(), 0);
  // And so a click there looks nothing up.
  await scanner.locator('[data-quiet] [data-line]').nth(1).click();
  assert.equal(await page.locator(TRIP).count(), 3);
  await page.close();
});

test('with no server to ask, the pane says why and keeps the text-search answer', { skip }, async () => {
  const page = await open({}, (s) => { s.lsp.servers[0]!.commands = [['gopls-that-is-not-installed']]; });
  await page.locator('[data-place] [data-name="Measure"]').first().click();
  const measure = trip(page, 'Measure');
  // A server that should have answered and could not is something to put right: a warning of its own, with the way to the servers.
  const fault = measure.getByRole('alert');
  await fault.filter({ hasText: /was not found on the PATH/ }).waitFor({ timeout: 10_000 });
  assert.equal((await tags(measure))[0], 'approximate: text search');
  assert.equal(await measure.locator('[data-asking]').count(), 0);
  assert.match(
    (await fault.textContent())!,
    /No precise answer: the language server could not give one.*gopls-that-is-not-installed was not found on the PATH\. Install it, or give a full path as command under \[lsp\.servers\.go\]/,
  );
  assert.match((await measure.locator('[data-info]').textContent())!, /^Found by searching the text/);
  await fault.getByRole('button', { name: /See the language servers/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await lookupsSay(page, /text search/);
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

  await page.locator('[data-place] [data-name="Measure"]').first().click();
  const pane = trip(page, 'Measure');
  // Not run, not asked about in a dialog: the pane keeps its text-search answer and says what would help.
  const decide = pane.getByRole('button', { name: 'Decide in Lookups, for Measure' });
  await decide.waitFor({ timeout: 10_000 });
  assert.equal((await tags(pane))[0], 'approximate: text search');
  assert.match((await pane.locator('[data-info]').textContent())!, /This repository has its own own-lsp installed, which is not run until you allow this repository's own tools/);
  await lookupsSay(page, /text search/);

  // The way from the pane to the question.
  await decide.click();
  const sheet = page.getByRole('dialog', { name: 'Lookups' });
  const ask = sheet.getByRole('group', { name: "Allow this repository's tools?" });
  await ask.waitFor();
  assert.match(await ask.innerText(), /This repository has its own own-lsp, and it has not been run\./);

  // One answer: the server starts, and the pane that was refused is answered.
  await ask.getByRole('button', { name: "Allow this repository's tools" }).click();
  await sheet.getByRole('button', { name: 'Stop allowing' }).waitFor({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await pane.getByText('precise: fake-lsp 1.0').waitFor({ timeout: 15_000 });
  assert.equal((await tags(pane))[0], 'precise: fake-lsp 1.0');
  await lookupsSay(page, /precise/);

  // Taken back: the server stops, and the pane is back to the text search and the offer.
  await lookups(page).click();
  await sheet.getByRole('button', { name: 'Stop allowing' }).click();
  await ask.waitFor({ timeout: 10_000 });
  await page.keyboard.press('Escape');
  await decide.waitFor({ timeout: 15_000 });
  assert.equal((await tags(pane))[0], 'approximate: text search');
  await page.close();
});
