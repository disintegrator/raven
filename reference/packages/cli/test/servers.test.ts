/// <reference lib="dom" />
// What the review says of the language servers and of its base, in a real browser on the page the
// real server gives: the header's Lookups and its
// sheet, with a scripted language server, the question about a repository's own tools, and the
// choice of base for a branch built on unmerged work. Needs Chrome (RAVEN_TEST_CHROME, default
// /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultSettings, type EngineOptions, type Settings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served, type ServeOptions } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const FAKE = fileURLToPath(new URL('../../core/test/fake-lsp.mjs', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-servers-'));
const offline = async () => { throw new Error('offline'); };

const SHAPE = 'package app\n\n// Shape is anything with an area.\ntype Shape interface {\n\tArea() int\n}\n\nfunc Measure(s Shape) int {\n\treturn s.Area()\n}\n';
const SQUARE = 'package app\n\n// Square implements Shape\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(Square{2})\n}\n';

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

function goRepository(): Fixture {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': SHAPE, 'square.go': 'package app\n\ntype Square struct{ side int }\n', '.gitignore': 'node_modules\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'square.go': SQUARE });
  return repo;
}
async function page(target: ServeOptions): Promise<Page> {
  const served = await serve(target);
  servers.push(served);
  const p = await browser!.newPage({ viewport: { width: 1500, height: 950 }, colorScheme: 'dark' });
  p.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await p.goto(served.url);
  await p.locator('h1').waitFor();
  return p;
}
/** A review served with a scripted language server for Go, changed as asked. */
function withServer(change: (s: Settings) => void = () => {}, dir = goRepository().dir, engine: EngineOptions = {}): Promise<Page> {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp = { ...settings.lsp, environment: 'none', servers: [{ name: 'go', languages: ['go'], roots: ['go.mod'], commands: [[process.execPath, FAKE]], env: {}, source: 'settings' }] };
  change(settings);
  return page({ dir, base: 'base', head: 'HEAD', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), ...engine, settings, gh: offline } });
}
const lookups = (p: Page) => p.getByRole('button', { name: /^Lookups/ });
const lookupsSay = (p: Page, re: RegExp) => lookups(p).filter({ hasText: re }).waitFor({ timeout: 15_000 });
/** The cells of a server's row in the sheet. */
const row = (p: Page, name: string) => p.getByRole('dialog').locator(`tr[data-server="${name}"] td`).allInnerTexts();

test('the header says lookups are precise, and the sheet how each server stands and where the settings are', { skip }, async () => {
  const p = await withServer((s) => { s.problems.push('lsp.colour is not a setting this version knows'); });
  await lookupsSay(p, /precise/);
  assert.equal(await lookups(p).locator('span').getAttribute('title'), 'Names are looked up by a language server.');
  await lookups(p).click();
  const sheet = p.getByRole('dialog', { name: 'Lookups' });
  await sheet.waitFor();
  assert.equal(new URL(p.url()).searchParams.get('sheet'), 'servers');
  await sheet.getByText('ready', { exact: true }).waitFor({ timeout: 10_000 });
  const cells = await row(p, 'go');
  assert.deepEqual(cells.slice(0, 3), ['go\nfake-lsp 1.0', 'go: 1 file here', 'ready']);
  assert.match(cells[4]!, new RegExp(`${basename(process.execPath)}.*for the whole repository`, 's'));
  const text = await sheet.innerText();
  assert.match(text, /config\.toml does not exist yet, so the built-in settings are in use/);
  assert.match(text, /nothing in a repository under review can change which programs run/);
  assert.match(text, /Mistakes in the file\. Each is left at its built-in value\.\s*lsp\.colour is not a setting this version knows/);
  // What the file can say is folded until asked for.
  assert.equal(await sheet.getByText('[lsp.servers.zig]').count(), 0);
  await sheet.getByRole('button', { name: /What the file can say/ }).click();
  await sheet.getByText(/\[lsp\.servers\.zig\]/).waitFor();
  await p.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await p.close();
});

test('with no server to ask, lookups are text search, and the sheet says why', { skip }, async () => {
  const p = await withServer((s) => { s.lsp.servers[0]!.commands = [['gopls-that-is-not-installed']]; });
  await lookups(p).locator('span[title="No language server could be used for go: those lookups are text searches."]').waitFor({ timeout: 15_000 });
  await lookupsSay(p, /text search/);
  await lookups(p).click();
  await p.getByRole('dialog').locator('tr[data-why="go"]').waitFor();
  assert.equal((await row(p, 'go'))[2], 'not installed');
  await p.close();
});

test("a repository's own server is asked about in the sheet, and one answer turns lookups precise", { skip }, async () => {
  // A repository whose dependencies installed a language server; none is on the PATH.
  const repo = goRepository();
  mkdirSync(join(repo.dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(repo.dir, 'node_modules', '.bin', 'own-lsp'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}"\n`);
  chmodSync(join(repo.dir, 'node_modules', '.bin', 'own-lsp'), 0o755);
  // The answer is kept on this machine: a machine of this test's own.
  const state = mkdtempSync(join(scratch, 'xdg-'));
  const was = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = state;
  try {
    const p = await withServer((s) => { s.lsp.servers[0]!.commands = [['own-lsp']]; }, repo.dir, { lsp: { env: { PATH: '/usr/bin:/bin' } } });
    // Text search, for a reason the tag gives when the pointer rests on it.
    await lookups(p).locator('span[title="This repository has its own own-lsp, which is not run until you allow it here."]').waitFor({ timeout: 15_000 });
    await lookupsSay(p, /text search/);

    await lookups(p).click();
    const sheet = p.getByRole('dialog', { name: 'Lookups' });
    const ask = sheet.getByRole('group', { name: "Allow this repository's tools?" });
    await ask.waitFor();
    const asked = await ask.innerText();
    assert.match(asked, /This repository has its own own-lsp, and it has not been run\./);
    assert.match(asked, /a pull request can change which one gets installed/);
    assert.match(asked, /it holds in every worktree of .*, and is kept on this machine/);
    assert.match(await sheet.locator('tr[data-why="go"]').innerText(), /None is on the PATH\. This repository has its own own-lsp, which has not been allowed: see below\./);

    // One answer: the server starts, and the sheet says so. The keyboard stays in the sheet.
    await ask.getByRole('button', { name: "Allow this repository's tools" }).click();
    const stop = sheet.getByRole('button', { name: 'Stop allowing' });
    await stop.waitFor({ timeout: 10_000 });
    assert.match(await sheet.innerText(), /Allowed, in every worktree of /);
    assert.equal(await ask.count(), 0);
    assert.ok(await stop.evaluate((b) => b === document.activeElement), 'the button that took the place of the one pressed has the focus');
    await sheet.getByText('ready', { exact: true }).waitFor({ timeout: 15_000 });
    await p.keyboard.press('Escape');
    await lookupsSay(p, /precise/);

    // Taken back: the question is asked again.
    await lookups(p).click();
    await stop.click();
    await ask.waitFor({ timeout: 10_000 });
    await p.close();
  } finally {
    if (was === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = was;
  }
});

/**
 * main ── c1 ── c2                       origin/main = c2 (origin/HEAD)
 *          └── a1 ── a2                  feature-a, origin/feature-a = a2
 *                     └── b1 ── b2       feature-b (checked out)
 */
function stacked(): Fixture {
  const repo = fixture();
  repo.git('remote', 'add', 'origin', 'https://example.invalid/repo.git');
  repo.commit('c0', { 'README.md': 'hello\n' });
  repo.commit('c1', { 'main.txt': '1\n' });
  repo.git('checkout', '--quiet', '-b', 'feature-a');
  repo.commit('a1', { 'a1.txt': 'a1\n' });
  repo.commit('a2', { 'a2.txt': 'a2\n' });
  repo.git('checkout', '--quiet', '-b', 'feature-b');
  const b1 = repo.commit('b1', { 'b1.txt': 'b1\n' });
  repo.commit('b2', { 'b2.txt': 'b2\n' });
  repo.git('checkout', '--quiet', 'main');
  const c2 = repo.commit('c2', { 'main.txt': '2\n' });
  repo.git('checkout', '--quiet', 'feature-b');
  repo.git('update-ref', 'refs/remotes/origin/main', c2);
  repo.git('update-ref', 'refs/remotes/origin/feature-a', 'feature-a');
  repo.git('update-ref', 'refs/remotes/origin/feature-b', b1);
  repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  repo.git('branch', '--quiet', '--set-upstream-to=origin/feature-b', 'feature-b');
  return repo;
}
const plain = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
const listed = (p: Page) => p.locator('a[data-file]').evaluateAll((links) => links.map((a) => a.getAttribute('data-file')).sort());

test('a branch built on unmerged work is offered the branch it builds on as its base, and the choice is kept', { skip }, async () => {
  const p = await page({ dir: stacked().dir, title: 'Stacked', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: plain(), gh: offline } });
  const bar = p.getByRole('group', { name: 'Base of the review' });
  await bar.getByText('The branch this one builds on is origin/feature-a, which is not in origin/main yet. This review against origin/main includes the work on that branch too.').waitFor();
  assert.deepEqual(await listed(p), ['a1.txt', 'a2.txt', 'b1.txt', 'b2.txt']);
  const choice = bar.getByRole('button', { name: 'Review against origin/feature-a 2 files, +2 −0' });
  assert.equal(await choice.getAttribute('title'), 'origin/feature-a is the branch this one builds on');

  await choice.click();
  await p.getByRole('region', { name: 'Notifications' }).getByText('Reviewing against origin/feature-a: 2 files, +2 −0.').waitFor();
  await bar.getByText('This review is against origin/feature-a, the branch this one builds on, which is not in origin/main yet. It shows only the work on this branch.').waitFor();
  assert.deepEqual(await listed(p), ['b1.txt', 'b2.txt']);
  await p.getByText(/ against origin\/feature-a$/).waitFor();
  await bar.getByRole('button', { name: 'Review against origin/main 4 files, +4 −0' }).waitFor();

  // The choice is the review's: it holds across a reload.
  await p.reload();
  await p.getByText(/ against origin\/feature-a$/).waitFor();
  await p.close();
});

test('a base that cannot be used is said so, over the one used instead', { skip }, async () => {
  const p = await page({ dir: stacked().dir, base: 'origin/release-9', reviewId: 'pr-4', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: plain(), gh: offline } });
  const bar = p.getByRole('group', { name: 'Base of the review' });
  assert.match(await bar.innerText(), /Could not use origin\/release-9 as the base, so this review is against origin\/main/);
  await p.close();
});
