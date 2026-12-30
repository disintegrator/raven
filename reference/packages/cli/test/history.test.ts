/// <reference lib="dom" />
// The history of the code a change touches, in a real browser on the page the real server gives:
// which commit last changed each line, where removed code came from, a unit's history, a commit and
// its pull request, and the history a copy carries. ui.test.ts checks some of it on gram; here it is
// a small repository whose GitHub is a stand-in (the gh command, as the core's history tests feed it). Needs Chrome
// (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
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
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-history-'));
const TITLE = 'Simpler parse';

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

// As in the core's history tests: on main, #10 adds Parse and #11 guards it; the change rewrites
// Parse's body. #11 was squash-merged with its pull request's description as its message; #10's
// message says something of its own.
const V1 = ['package app', '', '// Parse reads one record.', 'func Parse(s string) string {', '\tv := trim(s)', '\treturn v', '}', '', 'func trim(s string) string { return s }', ''];
const V2 = ['package app', '', '// Parse reads one record.', 'func Parse(s string) string {', '\tif s == "" {', '\t\treturn ""', '\t}', '\tv := trim(s)', '\treturn v', '}', '', 'func trim(s string) string { return s }', ''];
const WHY = 'Why: empty lines crashed it.';
const DESCRIPTION = `${WHY}\n\n- **empty** input\n- [the issue](https://github.com/acme/app/issues/3)\n\n<script>window.ran = true</script>\n\n<b>bold?</b> ![a picture](https://example.com/p.png)`;
function repository() {
  const repo = fixture();
  repo.git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  const c10 = repo.commit('feat: add the parser (#10)\n\nThe first parser: one record a line.', { 'go.mod': 'module example.test/app\n', 'app/parse.go': V1.join('\n') });
  const c11 = repo.commit(`fix: guard empty input (#11)\n\n${DESCRIPTION}`, { 'app/parse.go': V2.join('\n') });
  repo.git('checkout', '--quiet', '-b', 'feature');
  const body = [...V2.slice(0, 3), 'func Parse(s string) string {', '\treturn strings.TrimSpace(s)', '}', '', ...V2.slice(11)];
  repo.commit('feat: simpler parse', { 'app/parse.go': body.join('\n'), 'app/new.go': 'package app\n' });
  return { repo, c10, c11 };
}

/** GitHub, as the gh command answers: #11 is there, its description Markdown with raw HTML and a script in it; #10 cannot be reached. */
const gh = async (args: string[]) => {
  if (args[2] !== '11') throw new Error('GitHub is not reached from tests');
  return JSON.stringify({ number: 11, title: 'Guard empty input', body: DESCRIPTION, url: 'https://github.com/acme/app/pull/11', author: { login: 'octo' }, state: 'MERGED', mergedAt: '2026-01-02T00:00:00Z' });
};
const settings = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
const engineOptions = () => ({ stateRoot: mkdtempSync(join(scratch, 'state-')), cacheRoot: mkdtempSync(join(scratch, 'cache-')), settings: settings(), gh });
const newPage = async () => {
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  return page;
};

const PLACE = '[data-place="app/parse.go"]';
const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (page: Page, name: string) => page.locator(TRIP, { has: page.locator(`[data-title]:text-is("${name}")`) });
/** Every lane of your place that names a commit: its line at the base, what it says, and its title. */
const lanes = (page: Page) =>
  page.locator(`${PLACE} [data-lane][data-sha]`).evaluateAll((els) => els.map((e) => [(e.parentElement as HTMLElement).dataset.o, e.textContent, e.getAttribute('title')?.replace(/, [^:]+:/, ', …:')]));
const laneWidth = (page: Page) => page.locator(`${PLACE} [data-line]`).first().evaluate((e) => (e.querySelector('[data-lane]') as HTMLElement).getBoundingClientRect().width);

async function open() {
  const { repo, c10, c11 } = repository();
  const served = await serve({ dir: repo.dir, base: 'main', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: engineOptions() });
  servers.push(served);
  const page = await newPage();
  await page.goto(served.url);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator(`${PLACE} [data-line]`).first().waitFor();
  return { page, c10, c11 };
}

test('each line the change keeps or removes names the commit that last changed it, and removed code says where it came from', { skip }, async () => {
  const { page, c10, c11 } = await open();
  await page.locator(`${PLACE} [data-origin]`).waitFor();
  // A commit is named where it changes from the line above; the lane's edge carries it below.
  assert.deepEqual(await lanes(page), [
    ['2', '#10', '#10, …: feat: add the parser'], ['3', '', '#10, …: feat: add the parser'], ['4', '', '#10, …: feat: add the parser'],
    ['5', '#11', '#11, …: fix: guard empty input'], ['6', '', '#11, …: fix: guard empty input'], ['7', '', '#11, …: fix: guard empty input'],
    ['8', '#10', '#10, …: feat: add the parser'], ['9', '', '#10, …: feat: add the parser'],
    ['10', '', '#10, …: feat: add the parser'], ['11', '', '#10, …: feat: add the parser'], ['12', '', '#10, …: feat: add the parser'],
  ]);
  assert.deepEqual(await page.locator(`${PLACE} [data-lane][data-sha]`).evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-sha')))]), [c10, c11]);
  assert.equal(await page.locator(`${PLACE} [data-origin]`).innerText(), 'These removed lines were added in #11 (3 lines, today: guard empty input) and #10 (2 lines).');
  // Above the first of the removed lines it is about.
  assert.deepEqual(await page.locator(`${PLACE} [data-origin]`).evaluate((e) => (e.nextElementSibling as HTMLElement).dataset.o), '5');
  assert.equal(await laneWidth(page), 58);
  // A new file has no history: no lane.
  assert.equal(await page.locator('[data-path="app/new.go"] [data-history]').count(), 0);

  // Turned off, the lanes and what is said of removed code go, and the address says so, across a reload.
  const toggle = page.getByRole('button', { name: 'Line history' });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await toggle.getAttribute('title'), 'Show which commit last changed each existing line, and where removed code came from');
  await toggle.click();
  await page.locator(`${PLACE} [data-origin]`).waitFor({ state: 'detached' });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(new URL(page.url()).searchParams.get('history'), 'false');
  assert.equal(await laneWidth(page), 0);
  await page.reload();
  await page.locator(`${PLACE} [data-line]`).first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Line history' }).getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator(`${PLACE} [data-origin]`).count(), 0);
  await page.getByRole('button', { name: 'Line history' }).click();
  await page.locator(`${PLACE} [data-origin]`).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('history'), null, 'on is the way it starts');

  // A unit that was there before the change has its history: the commits that shaped it, newest first, down to the one that made it.
  await page.getByRole('button', { name: 'History of Parse' }).click();
  const history = trip(page, 'Parse history');
  await history.getByRole('heading', { name: 'Changes, newest first' }).waitFor();
  assert.equal(await history.getByRole('button', { name: 'History of Parse' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'History of Parse' }).getAttribute('title'), 'The commits that shaped this before this change');
  assert.deepEqual(await history.locator('[data-from]').innerText(), 'from parse.go');
  assert.match(await history.innerText(), /2 changes before this review\nsince \d{4}-\d\d-\d\d\n+Lines 3 to 11 of parse\.go at the merge base, followed back through edits and renames\./);
  assert.deepEqual(
    await history.locator('[data-entry]').evaluateAll((els) => els.map((e) => (e.firstElementChild as HTMLElement).innerText.replace(/\s+/g, ' '))),
    ['This review +1 −5', '#11 today fix: guard empty input +3', '#10 today feat: add the parser created +6'],
  );
  // What each changed there, folded until asked for.
  const created = history.locator(`[data-entry="${c10}"]`);
  assert.equal(await created.locator('[data-diff]').count(), 0);
  await created.getByRole('button', { name: 'What it changed here' }).click();
  assert.ok((await created.locator('[data-diff] div').allTextContents()).includes('+func Parse(s string) string {'));

  // A commit in the history opens from it: what git says, and its pull request, from GitHub.
  await history.getByRole('button', { name: 'Open #11: fix: guard empty input' }).click();
  const commit = trip(page, '#11');
  await commit.locator('[data-description]').waitFor();
  assert.equal(await commit.locator('[data-from]').innerText(), 'from Parse history');
  assert.equal(await commit.locator('[data-subject]').innerText(), 'fix: guard empty input');
  assert.equal(await commit.locator('[data-author]').innerText(), 'Written by Test <test@example.com>');
  assert.deepEqual(
    await commit.getByRole('link').evaluateAll((els) => els.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])),
    [
      ['Open #11 on GitHub', 'https://github.com/acme/app/pull/11', '_blank', 'noopener noreferrer'],
      ['Open the commit on GitHub', `https://github.com/acme/app/commit/${c11}`, '_blank', 'noopener noreferrer'],
      ['the issue', 'https://github.com/acme/app/issues/3', '_blank', 'noopener noreferrer'],
      ['a picture', 'https://example.com/p.png', '_blank', 'noopener noreferrer'],
    ],
  );
  assert.equal(await commit.getByRole('heading', { name: 'Pull request #11' }).count(), 1);
  assert.match(await commit.locator('[data-pull-request]').innerText(), /^Guard empty input, opened by @octo, merged 2026-01-02\n/);
  // The description is Markdown. Raw HTML in it is text: the script is not run, the tag is not bold, the picture is not fetched.
  const description = commit.locator('[data-description]');
  assert.deepEqual(await description.locator('li').allInnerTexts(), ['empty input', 'the issue']);
  assert.equal(await description.locator('strong').innerText(), 'empty');
  assert.equal(await description.getByText('<script>window.ran = true</script>').count(), 1);
  assert.equal(await description.getByText('<b>bold?</b>', { exact: false }).count(), 1);
  assert.deepEqual([await description.locator('script, b, img').count(), await page.evaluate(() => (window as unknown as { ran?: boolean }).ran ?? false)], [0, false]);
  // A squash merge's message is its pull request's description: shown once.
  assert.equal(await commit.getByRole('button', { name: 'Commit message' }).count(), 0);
  assert.equal(await commit.getByRole('heading', { name: /^Files it changed/ }).textContent(), 'Files it changed1');
  assert.deepEqual(await commit.locator('[data-changed-file]').allInnerTexts(), ['app/parse.go\n+3']);

  // A commit named above removed code opens from your place, on a lane of its own below the history. Its pull request cannot be read: it says why.
  await page.locator(`${PLACE} [data-origin]`).getByRole('button', { name: '#10', exact: true }).click();
  const first = trip(page, '#10');
  await first.getByText('Could not fetch it: GitHub is not reached from tests.').waitFor();
  assert.equal(await first.locator('[data-from]').innerText(), 'from parse.go');
  // Its own message says something else: it is shown, open, as plain text.
  assert.equal(await first.locator('[data-message]').innerText(), 'The first parser: one record a line.');
  const top = (name: string) => trip(page, name).evaluate((e) => (e.parentElement as HTMLElement).offsetTop);
  assert.ok((await top('#10')) > (await top('Parse history')), 'the commit is on a lane below the history');
  assert.equal(await page.locator('[data-tally]').innerText(), '2 lines of inquiry');

  // So does a lane, from the pane it is in: here a commit already open is gone back to.
  await page.keyboard.press('Escape');
  await page.locator(`${PLACE} [data-lane][data-sha="${c10}"]`).first().click();
  await page.waitForFunction(() => document.querySelector('section[data-focus] [data-title]')?.textContent === '#10');
  assert.equal(await page.locator(TRIP).count(), 3);
  await page.close();
});

test('a place in a file of the change shows the history of its lines too', { skip }, async () => {
  const { repo } = repository();
  const served = await serve({ dir: repo.dir, base: 'main', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: engineOptions() });
  servers.push(served);
  // The canvas kept with the review has a pane on a place in parse.go, from new.go.
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T,>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const target = { kind: 'place', path: 'app/parse.go', line: 8 };
  await post('/api/rpc/canvas.set', { changeSetId: id, canvas: { format: 'raven.canvas', version: 1, mode: 'outline', place: 'app/new.go', focus: 'p1', roots: [{ path: 'app/new.go', width: 1 }], panes: [{ id: 'p1', root: 'app/new.go', from: 'home', width: 1, target }] } });
  const page = await newPage();
  await page.goto(served.url);
  const place = trip(page, 'parse.go:8');
  await place.locator('[data-origin]').waitFor();
  assert.equal(await place.locator('[data-lane][data-sha]').first().innerText(), '#10');
  assert.equal(await place.locator('[data-origin]').innerText(), 'These removed lines were added in #11 (3 lines, today: guard empty input) and #10 (2 lines).');
  // Its units are not headed there, so it offers no history of them.
  assert.equal(await place.getByRole('button', { name: 'History of Parse' }).count(), 0);
  await page.close();
});

// What a copy carries (share.test.ts): the history of every file it shows, and the panes its author opened.
const AGENT_VIEWER = fileURLToPath(new URL('./web/viewer-agent.ts', import.meta.url));
test('a shared copy shows the history it was shared with; a commit its author never opened goes again, with the reason', { skip }, async () => {
  const { repo, c11 } = repository();
  const engine = new ReviewEngine(engineOptions());
  engines.push(engine);
  const change = await engine.open({ dir: repo.dir, base: 'main', head: 'HEAD', reviewId: 'r1' });
  await engine.setCanvas(change.id, { format: 'raven.canvas', version: 1, mode: 'outline', place: 'app/parse.go', focus: 'p1', roots: [{ path: 'app/parse.go', width: 1 }], panes: [{ id: 'p1', root: 'app/parse.go', from: 'home', width: 1, target: { kind: 'commit', sha: c11, label: '#11' } }] });
  const snapshot = await engine.snapshot(change.id, { title: TITLE });
  const file = join(scratch, 'shared-history.html');
  writeFileSync(file, snapshotHtml(snapshot, await buildScript({ entry: AGENT_VIEWER, runtime: 'redact' })));

  const page = await newPage();
  await page.goto(pathToFileURL(file).href);
  await page.locator(`${PLACE} [data-origin]`).waitFor();
  assert.equal(await page.locator(`${PLACE} [data-origin]`).innerText(), 'These removed lines were added in #11 (3 lines, today: guard empty input) and #10 (2 lines).');
  // The commit its author opened, with the pull request as it was read then.
  const commit = trip(page, '#11');
  await commit.locator('[data-description]').waitFor();
  assert.equal(await commit.locator('[data-subject]').innerText(), 'fix: guard empty input');
  // One the author never opened: the pane goes, and the copy says why.
  await page.locator(`${PLACE} [data-origin]`).getByRole('button', { name: '#10', exact: true }).click();
  await page.getByRole('region', { name: 'Notifications' }).getByText('This commit was not opened in the review that was shared.').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('section[data-pane]:not([data-pane="home"])').length === 1);
  // The header offers what a copy can do: line history and find, and no lookups.
  const header = await page.locator('header').first().getByRole('button').allInnerTexts();
  assert.deepEqual(header.filter((t) => ['Line history', 'Find', 'Lookups'].some((w) => t.startsWith(w))), ['Line history', 'Find']);
  await page.close();
});
