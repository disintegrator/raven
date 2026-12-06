/// <reference lib="dom" />
// The Focus view (decision 0016), in a real browser on a small repository: what an agent folds away
// shows as one row a run, saying why, and opens in place; it is not counted as read; a note on
// folded lines lets the fold go; and the view an agent asks for reaches a page that is open, over
// the reviewer's own choice, which they can then make again. The settings name the view a review
// opens in. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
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
const scratch = mkdtempSync(join(tmpdir(), 'raven-focus-'));
const offline = async () => { throw new Error('offline'); };

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

// handlers.go: getUser becomes loadUser, at three calls; loadUser itself is new, and an import comes with it.
const call = (name: string, fn: string, body: string) => `func ${name}(w http.ResponseWriter, r *http.Request) {\n\tu := ${fn}(r)\n\t${body}\n}\n`;
const BEFORE = `package api\n\nimport (\n\t"fmt"\n\t"net/http"\n)\n\n${call('Show', 'getUser', 'fmt.Fprintf(w, "%s", u.Name)')}\n${call('Edit', 'getUser', 'u.Name = r.FormValue("name")')}\n${call('Remove', 'getUser', 'u.Delete()')}\nfunc getUser(r *http.Request) *User {\n\treturn users[r.URL.Query().Get("id")]\n}\n`;
const AFTER = `package api\n\nimport (\n\t"fmt"\n\t"log/slog"\n\t"net/http"\n)\n\n${call('Show', 'loadUser', 'fmt.Fprintf(w, "%s", u.Name)')}\n${call('Edit', 'loadUser', 'u.Name = r.FormValue("name")')}\n${call('Remove', 'loadUser', 'u.Delete()')}\nfunc loadUser(r *http.Request) *User {\n\tid := r.URL.Query().Get("id")\n\tu, ok := users[id]\n\tif !ok {\n\t\tslog.Warn("no such user", "id", id)\n\t\treturn &User{}\n\t}\n\treturn u\n}\n`;
const RENAME = 'the rename of `getUser` to `loadUser`, at a call';
const FOLDS = [
  { path: 'handlers.go', side: 'new', line: 5, why: 'an import of `log/slog`' },
  { path: 'handlers.go', side: 'old', line: 14, why: RENAME },
  { path: 'handlers.go', side: 'new', line: 15, why: RENAME },
  { path: 'handlers.go', side: 'old', line: 19, why: RENAME },
  { path: 'handlers.go', side: 'new', line: 20, why: RENAME },
];

type Rpc = <T>(method: string, input?: Record<string, unknown>) => Promise<T>;
async function open(view?: 'focus' | 'diff' | 'file'): Promise<{ page: Page; rpc: Rpc }> {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/api\n', 'handlers.go': BEFORE });
  repo.git('branch', 'base');
  repo.commit('second', { 'handlers.go': AFTER });
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  if (view) settings.review.view = view;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: 'Load users safely', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: offline } });
  servers.push(served);
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T,>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const rpc: Rpc = (method, input = {}) => post(`/api/rpc/${method}`, { changeSetId: id, ...input });
  const page = await browser!.newPage({ viewport: { width: 1500, height: 1000 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  return { page, rpc: async (method, input) => (await rpc(method, input)) as never };
}
const go = async (page: Page, url: string) => {
  await page.goto(url);
  await page.locator('[data-place="handlers.go"] [data-line]').first().waitFor();
};
const urlOf = (page: Page) => page.url();
/** The fold rows of your place, as they read. */
const folds = (page: Page) => page.locator('[data-place] [data-fold]').allTextContents();
const caption = (page: Page) => page.getByRole('banner').locator('[data-folded]');
const on = (page: Page) => page.locator('[data-place] [role="radiogroup"] [aria-checked="true"]').first().textContent();
const said = (page: Page, text: string) => page.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();

/** The page has asked the server again (it asks every few seconds), and drawn what it heard. */
const polled = async (page: Page, method: string) => {
  await page.waitForResponse((r) => r.url().endsWith(`/api/rpc/${method}`), { timeout: 8000 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};

test('what an agent folds shows as a row a run, saying why; it opens in place, and is not counted as read', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('focus.put', { author: 'An agent', folds: FOLDS });
  await go(page, servers.at(-1)!.url);
  assert.equal(await on(page), 'Focus');
  // A line removed and the line that took its place, said the same way, are one row.
  assert.deepEqual(await folds(page), [
    '⋯1 added line folded:an import of log/slog',
    `⋯2 changed lines folded:the rename of getUser to loadUser, at a call`,
    `⋯2 changed lines folded:the rename of getUser to loadUser, at a call`,
  ]);
  assert.equal(await page.locator('[data-place] [data-fold] code').first().textContent(), 'log/slog');
  // Show's rename is left as the example: its lines are there.
  assert.equal(await page.locator('[data-place] [data-line="remove"][data-o="9"]').count(), 1);
  assert.equal(await page.locator('[data-place] [data-line="remove"][data-o="14"]').count(), 0);
  // Not read, and not to be read: the progress leaves them out, and says so.
  assert.equal(await caption(page).innerText(), '5 changed lines folded by an agent, not counted\nShow them');
  assert.match(await page.getByRole('banner').innerText(), /0% viewed: 0 of 12 changed lines in 1 file/);

  // Opened, a fold's lines are where its row was.
  await page.locator('[data-place] [data-fold]').nth(1).click();
  await page.locator('[data-place] [data-line="remove"][data-o="14"]').waitFor();
  assert.equal(await page.locator('[data-place] [data-line="add"][data-n="15"]').count(), 1);
  assert.equal((await folds(page)).length, 2);

  // The Diff view shows every changed line; the header still says what was folded, and offers nothing more.
  await caption(page).getByRole('button', { name: 'Show them' }).click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'diff');
  assert.deepEqual([await on(page), (await folds(page)).length], ['Diff', 0]);
  assert.equal(await caption(page).innerText(), '5 changed lines folded by an agent, not counted');
});

test('a note on folded lines lets the fold go: a place with a note is something to read', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('focus.put', { author: 'An agent', folds: FOLDS });
  await go(page, servers.at(-1)!.url);
  assert.equal((await folds(page)).length, 3);
  // The reviewer notes Edit's call: the fold of that line is let go, and the line counts again. The
  // removed line it took the place of is a fold of its own, and still says what it is.
  await rpc('notes.add', { stop: { path: 'handlers.go', line: 15, body: 'Is Edit fine with an empty user?' } });
  await page.reload();
  await page.locator('[data-place] [data-note]').waitFor();
  assert.deepEqual(await folds(page), ['⋯1 added line folded:an import of log/slog', `⋯1 removed line folded:${RENAME.replace(/`/g, '')}`, `⋯2 changed lines folded:${RENAME.replace(/`/g, '')}`]);
  assert.equal(await page.locator('[data-place] [data-line="add"][data-n="15"]').count(), 1);
  assert.equal(await caption(page).innerText(), '4 changed lines folded by an agent, not counted\nShow them');
});

test('the view an agent asks for reaches an open page over the reviewer\'s choice, who can choose again; the settings name where a review opens', { skip }, async () => {
  const { page, rpc } = await open('diff');
  await go(page, servers.at(-1)!.url);
  // The settings say Diff: the review opens there, and nothing is in the address.
  assert.equal(await on(page), 'Diff');
  assert.equal(new URL(urlOf(page)).searchParams.get('view'), null);
  // The reviewer chooses Focus, which goes in the address.
  await page.locator('[data-place]').getByRole('radio', { name: 'Focus' }).click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'focus');

  // An agent folds lines and asks for the whole file: the page hears of both, and shows the whole file.
  await rpc('focus.put', { author: 'An agent', folds: FOLDS });
  await said(page, 'An agent folded 5 changed lines away, in 5 runs. They show in the Focus view as one row each.');
  await rpc('focus.view', { shown: 'file' });
  await said(page, 'An agent asked for the File view.');
  await page.waitForFunction(() => document.querySelector('[data-place] [role="radiogroup"] [aria-checked="true"]')?.textContent === 'File');
  assert.equal(new URL(urlOf(page)).searchParams.get('view'), null, 'the reviewer\'s choice gave way to the agent\'s');

  // The reviewer chooses again, and theirs stands: through a reload, and while the agent asks nothing new.
  await page.locator('[data-place]').getByRole('radio', { name: 'Focus' }).click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('view') === 'focus');
  await polled(page, 'focus.get');
  assert.equal(await on(page), 'Focus');
  await page.reload();
  await page.locator('[data-place] [data-fold]').first().waitFor();
  assert.equal(await on(page), 'Focus');
});
