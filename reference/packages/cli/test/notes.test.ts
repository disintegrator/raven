/// <reference lib="dom" />
// Lines of inquiry written out in a review (decision 0014), in a real browser on a small repository:
// what an agent wrote shows under the lines it is about and is listed in the outline, and the
// reviewer adds notes of their own and takes notes away. Walking an inquiry as a line of panes is
// walk.test.ts's. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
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
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-notes-'));
const offline = async () => { throw new Error('offline'); };
const TITLE = 'Count by the thousand';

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

// calc.go: 240 small functions, one a line, from line 3; the change rewrites every twelfth. Line 102
// (f100) is far from any change, so the diff folds it away unless something is said about it.
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: 240 }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;
function repository(name?: string): Fixture {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false) });
  repo.git('branch', 'base');
  if (name) repo.git('config', 'user.name', name);
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  return repo;
}
const settings = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
const newPage = async () => {
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  return page;
};

type Rpc = <T>(method: string, input?: Record<string, unknown>) => Promise<T>;
/** The page of the change, and the calls an agent's host makes: through the same calls the page makes, with the page's key. */
async function open(name?: string): Promise<{ page: Page; rpc: Rpc; repo: Fixture }> {
  const repo = repository(name);
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline } });
  servers.push(served);
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T,>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const page = await newPage();
  await page.goto(served.url);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator('[data-place="calc.go"] [data-line]').first().waitFor();
  return { page, repo, rpc: (method, input = {}) => post(`/api/rpc/${method}`, { changeSetId: id, ...input }) };
}

const INQUIRY = {
  title: 'How the hundredth is counted', summary: 'It is counted by `f100`, which the change left alone.\n\nThe change is in every twelfth.', author: 'An agent',
  stops: [
    { path: 'calc.go', line: 102, body: '`f100` returns its own number.' },
    { path: 'note.go', body: 'A new file: it only calls `f001`.' },
    { path: 'go.mod', line: 1, body: 'The module all of it is in.' },
  ],
};
const said = (page: Page, text: string) => page.getByRole('region', { name: 'Notifications' }).getByText(text).waitFor();
const outline = (page: Page) => page.getByRole('region', { name: 'Lines of inquiry' });
/** The inquiries in the outline: each one's question and how many stops. */
const listed = (page: Page) => page.locator('[data-inquiry]').evaluateAll((els) => els.map((e) => [...e.children].map((c) => c.textContent)));
/** Every note of the open file: what its heading says, who wrote it, and its words. */
const notes = (page: Page) =>
  page.locator('[data-root="calc.go"] [data-note]').evaluateAll((els) => els.map((e) => [e.querySelector('[data-note-heading]')!.textContent, e.querySelector('[data-note-author]')!.textContent, e.querySelector('[data-prose]')!.textContent]));
const notesCount = (page: Page, n: number) => page.waitForFunction((count) => document.querySelectorAll('[data-root="calc.go"] [data-note]').length === count, n);
const unsent = (page: Page) => page.getByTitle('Comments not sent yet').innerText();

/** The page has asked the server again (it asks every few seconds), and drawn what it heard. */
const polled = async (page: Page, method: string) => {
  await page.waitForResponse((r) => r.url().endsWith(`/api/rpc/${method}`), { timeout: 8000 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};

test('what an agent writes out shows in the review as it arrives, under the lines it is about and at the top of the outline', { skip }, async () => {
  const { page, rpc } = await open();
  assert.equal(await page.locator('[data-inquiry]').count(), 0);

  // The agent writes; the page hears of it within moments, and says so.
  await rpc('notes.put', INQUIRY);
  await said(page, 'An agent wrote out a line of inquiry: "How the hundredth is counted". It is at the top of the outline.');
  assert.deepEqual(await listed(page), [['How the hundredth is counted', '3 stops']]);
  assert.equal(await outline(page).locator('span').first().innerText(), 'Lines of inquiry');

  // The note stands under its line, which the diff now shows with the lines around it, as it does a changed one.
  await notesCount(page, 1);
  assert.deepEqual(await notes(page), [['How the hundredth is counted, 1 of 3: line 102', 'An agent', 'f100 returns its own number.']]);
  const note = page.locator('[data-root="calc.go"] [data-note]');
  assert.deepEqual(await note.evaluate((e) => [(e.previousElementSibling as HTMLElement).dataset.n, (e.previousElementSibling as HTMLElement).dataset.line, e.querySelector('[data-prose] code')!.textContent]), ['102', 'context', 'f100']);
  assert.deepEqual(
    await page.locator('[data-root="calc.go"] [data-line]').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.n)).filter((n) => n >= 97 && n <= 107)),
    [97, 98, 99, 100, 101, 102, 103, 104, 105, 107],
    'the change at 98 keeps lines up to 101, the note at 102 those up to 105; 106 is still folded',
  );
  // It is set as text: what an agent wrote never reaches the page as markup.
  assert.equal(await note.getByText('explained', { exact: true }).count(), 1);
  // Not written as steps: no number beside it.
  assert.equal(await note.locator('[data-note-step]').count(), 0);

  // Walked (walk.test.ts follows the panes it lays out): it opens with its panel, which says what it
  // adds up to, in Markdown, in the agent's name, and lists the stops. The outline only lists it.
  await page.locator('[data-inquiry]').click();
  const opening = page.locator('[data-opening]');
  await opening.waitFor();
  assert.equal(await page.locator('[data-inquiry]').getAttribute('aria-current'), 'true');
  assert.equal(await outline(page).locator('[data-walked], [data-summary], [data-stop]').count(), 0);
  assert.equal(await opening.getByText('Begun by An agent. It explains; it asks nothing of anybody.').count(), 1);
  assert.deepEqual(await opening.locator('[data-summary] p').evaluateAll((els) => els.map((p) => [p.textContent, [...p.querySelectorAll('code')].map((c) => c.textContent)])), [['It is counted by f100, which the change left alone.', ['f100']], ['The change is in every twelfth.', []]]);
  assert.deepEqual(await opening.locator('[data-stop]').allTextContents(), ['calc.go, line 102', 'note.go', 'go.mod, line 1']);
  // The router writes a value that reads as a number in quotes, so that it reads back as the string it is.
  assert.equal(new URL(page.url()).searchParams.get('inquiry')?.replace(/^"(.*)"$/, '$1'), (await rpc<{ inquiries: Array<{ id: string }> }>('notes.get')).inquiries[0]!.id, 'the one walked is in the address');

  // The note leads on to the next stop, and back to the panel: walk.test.ts walks them, as a line of panes.
  assert.deepEqual(await note.getByRole('button').allTextContents(), ['Remove', 'Back to the start', 'Next stop']);

  // Written again by the agent, it is replaced where it stands: one stop now.
  await rpc('notes.put', { ...INQUIRY, stops: [{ path: 'calc.go', line: 14, endLine: 15, body: 'The first of the twelfths.' }] });
  await page.waitForFunction(() => document.querySelector('[data-inquiry]')?.lastElementChild?.textContent === '1 stop');
  await page.waitForFunction(() => document.querySelector('[data-root="calc.go"] [data-note-heading]')?.textContent === 'How the hundredth is counted, 1 of 1: lines 14 to 15');
  assert.deepEqual(await notes(page), [['How the hundredth is counted, 1 of 1: lines 14 to 15', 'An agent', 'The first of the twelfths.']]);
  assert.equal(await page.locator('[data-root="calc.go"] [data-note]').evaluate((e) => (e.previousElementSibling as HTMLElement).dataset.n), '15', 'under the last of its lines');
  // It explains, and is no part of the review's answer: there is still no comment to send.
  assert.equal(await unsent(page), '0');

  // Written as steps, each note has its number beside it: this one is the first of two.
  await rpc('notes.put', { ...INQUIRY, numbered: true, stops: [{ path: 'calc.go', line: 14, body: 'First.' }, { path: 'calc.go', line: 102, body: 'Second.' }] });
  await page.waitForFunction(() => document.querySelectorAll('[data-root="calc.go"] [data-note-step]').length === 2);
  assert.deepEqual(await page.locator('[data-root="calc.go"] [data-note-step]').evaluateAll((els) => els.map((e) => [(e as HTMLElement).dataset.noteStep, e.textContent])), [['1', '1/ 2'], ['2', '2/ 2']]);
});

test('the reviewer writes notes of their own, signed with their name, and takes notes away', { skip }, async () => {
  // The name git signs this person's commits with is the name on their notes.
  const me = 'Rae Reviewer';
  const { page, rpc } = await open(me);
  const write = async (line: number, body: string) => {
    await page.locator(`[data-root="calc.go"] [data-line]:not([data-line="remove"])[data-n="${line}"]`).hover();
    await page.getByRole('button', { name: `Comment on line ${line}`, exact: true }).click();
    const composer = page.getByRole('form', { name: `Comment on line ${line}` });
    await composer.getByRole('textbox').fill(body);
    await composer.getByRole('button', { name: `Keep as a note on line ${line}` }).click();
    await composer.waitFor({ state: 'detached' });
  };

  // With nothing being walked, a note begins the reviewer's own line of inquiry, called Notes.
  const composer = page.getByRole('form', { name: 'Comment on line 14' });
  await page.locator('[data-root="calc.go"] [data-line="add"][data-n="14"]').hover();
  await page.getByRole('button', { name: 'Comment on line 14', exact: true }).click();
  assert.equal(await composer.getByRole('button', { name: 'Keep as a note on line 14' }).getAttribute('title'), 'Keep this as a note of your own: it explains, and is not sent to anybody');
  // A note needs words, as a comment does.
  await composer.getByRole('button', { name: 'Keep as a note on line 14' }).click();
  await composer.getByText('Write something first.').waitFor();
  await composer.getByRole('button', { name: 'Cancel the comment on line 14' }).click();
  await write(14, 'A thousand `f012`s.');
  await notesCount(page, 1);
  assert.deepEqual(await notes(page), [['Notes, 1 of 1: line 14', me, 'A thousand f012s.']]);
  assert.equal(await page.locator('[data-inquiry][aria-current="true"]').innerText(), 'Notes\n1 stop');
  // It is kept as a note, not as a comment: nothing is waiting to be sent, and the page does not tell itself what it wrote.
  assert.deepEqual([await unsent(page), (await rpc<{ comments: unknown[] }>('review.get')).comments.length], ['0', 0]);
  await polled(page, 'notes.get');
  assert.equal(await page.getByRole('region', { name: 'Notifications' }).getByText('wrote out a line of inquiry').count(), 0);

  // While an agent's inquiry is being walked, a note goes on that one, under the reviewer's name.
  await rpc('notes.put', INQUIRY);
  await page.waitForFunction(() => document.querySelectorAll('[data-inquiry]').length === 2);
  await page.getByRole('button', { name: 'How the hundredth is counted, 3 stops' }).click();
  await page.locator('[data-inquiry][aria-current="true"]', { hasText: 'How the hundredth' }).waitFor();
  await page.locator('[data-root="calc.go"] [data-line="add"][data-n="26"]').hover();
  await page.getByRole('button', { name: 'Comment on line 26', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Keep as a note on line 26' }).getAttribute('title'), 'Keep this as a note on "How the hundredth is counted": it explains, and is not sent to anybody');
  await page.getByRole('form', { name: 'Comment on line 26' }).getByRole('button', { name: 'Cancel the comment on line 26' }).click();
  await write(26, 'And the second.');
  await notesCount(page, 3);
  assert.deepEqual(await notes(page), [
    ['Notes, 1 of 1: line 14', me, 'A thousand f012s.'],
    ['How the hundredth is counted, 4 of 4: line 26', me, 'And the second.'],
    ['How the hundredth is counted, 1 of 4: line 102', 'An agent', 'f100 returns its own number.'],
  ]);
  const kept = await rpc<{ inquiries: Array<{ title: string; author: string; stops: Array<{ author?: string }> }> }>('notes.get');
  assert.deepEqual(kept.inquiries.map((q) => [q.title, q.author, q.stops.map((s) => s.author ?? null)]), [['Notes', me, [me]], ['How the hundredth is counted', 'An agent', [null, null, null, me]]]);

  // One note is taken away, then a whole line of inquiry; the last note of one takes it along.
  await page.getByRole('button', { name: 'Remove this note: How the hundredth is counted, 4 of 4: line 26' }).click();
  await notesCount(page, 2);
  await page.getByRole('button', { name: 'How the hundredth is counted, 3 stops' }).click();
  await page.getByRole('button', { name: 'Remove it from this review' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-inquiry]').length === 1);
  await notesCount(page, 1);
  await page.getByRole('button', { name: 'Remove this note: Notes, 1 of 1: line 14' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-inquiry]').length === 0);
  assert.equal(await page.getByRole('region', { name: 'Lines of inquiry' }).count(), 0);
  assert.deepEqual((await rpc<{ inquiries: unknown[] }>('notes.get')).inquiries, []);
});

test('a note about lines that no longer read as they did says so', { skip }, async () => {
  const { page, rpc, repo } = await open();
  await rpc('notes.put', { title: 'The first twelfth', summary: 'Twelve.', author: 'An agent', stops: [{ path: 'calc.go', line: 14, body: 'A thousand times.' }, { path: 'calc.go', line: 3, body: 'Where it starts.' }] });
  await notesCount(page, 2);
  assert.equal(await page.locator('[data-note][data-stale]').count(), 0);
  // The code moves on under it; the page is opened again on the change as it now stands.
  repo.commit('third', { 'calc.go': calc(true).replace('return 12000', 'return 12') });
  await page.reload();
  await page.locator('[data-place="calc.go"] [data-note][data-stale]').waitFor();
  const stale = page.locator('[data-note][data-stale]');
  assert.equal(await stale.locator('[data-note-heading]').innerText(), 'The first twelfth, 1 of 2: line 14');
  await stale.getByText('These lines have changed since this was written.').waitFor();
  assert.equal(await page.locator('[data-note]:not([data-stale])').locator('[data-note-heading]').innerText(), 'The first twelfth, 2 of 2: line 3');
  // Its panel marks it too.
  await page.locator('[data-inquiry]').click();
  await page.locator('[data-opening]').waitFor();
  assert.deepEqual(await page.locator('[data-opening] [data-stop]').evaluateAll((els) => els.map((b) => [b.textContent, b.hasAttribute('data-stale')])), [['calc.go, line 14', true], ['calc.go, line 3', false]]);
});

// Notes go with a shared file (decision 0014, point 12): a reader sees them, and can write none.
const AGENT_VIEWER = fileURLToPath(new URL('./web/viewer-agent.ts', import.meta.url));
test('a shared copy carries its notes, and its reader can neither write one nor take one away', { skip }, async () => {
  const engine = new ReviewEngine({ stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline });
  engines.push(engine);
  const change = await engine.open({ dir: repository('Ada Author').dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
  await engine.putInquiry(change.id, INQUIRY);
  await engine.upsertComment(change.id, { anchor: { path: 'calc.go', side: 'new', line: 14 }, body: 'A thousand?' });
  const snapshot = await engine.snapshot(change.id, { title: TITLE });
  const file = join(scratch, 'shared-notes.html');
  writeFileSync(file, snapshotHtml(snapshot, await buildScript({ entry: AGENT_VIEWER, runtime: 'redact' })));

  const page = await newPage();
  await page.goto(pathToFileURL(file).href);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await notesCount(page, 1);
  assert.deepEqual(await notes(page), [['How the hundredth is counted, 1 of 3: line 102', 'An agent', 'f100 returns its own number.']]);
  assert.deepEqual(await page.locator('[data-root="calc.go"] [data-note]').getByRole('button').allTextContents(), ['Back to the start', 'Next stop']);
  await page.locator('[data-inquiry]').click();
  await page.locator('[data-opening]').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Remove it from this review' }).count(), 0);
  // Walking laid its stops out as panes (walk.test.ts), and the history of the code names its
  // commits above every run of removed lines (history.test.ts): both put away, so that the
  // controls below are among those the bridge lists.
  await page.locator('[data-journey] [data-slot="menu-trigger"]').click();
  await page.getByRole('menuitem', { name: 'Close side trips' }).click();
  await page.waitForFunction(() => !document.querySelector('section[data-pane]:not([data-pane="home"])'));
  await page.getByRole('button', { name: 'Line history' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-origin]'));
  // Nothing to keep as a note: a reader comments.
  await page.locator('[data-root="calc.go"] [data-line="add"][data-n="14"]').hover();
  await page.getByRole('button', { name: 'Comment on line 14', exact: true }).click();
  assert.deepEqual(await page.getByRole('form', { name: 'Comment on line 14' }).getByRole('button').allTextContents(), ['Add comment', 'Cancel']);

  // ui-sdk's bridge lists the controls an agent could use: each of the notes' and the composer's has a name, and no two the same.
  const controls = await page.evaluate(() => {
    const { agent } = window as unknown as { agent: { snapshot(): Array<{ component: string; label?: string; offPage?: boolean }> } };
    return agent.snapshot().filter((c) => !c.offPage && c.component !== 'more').map((c) => `${c.component}: ${c.label ?? ''}`);
  });
  const mine = [
    'button: Next stop, 2 of 3 of How the hundredth is counted',
    'button: Back to the start of How the hundredth is counted', 'button: How the hundredth is counted, 3 stops',
    'textarea: Comment on line 14', 'button: Add comment on line 14', 'button: Cancel the comment on line 14',
  ];
  assert.deepEqual(controls.filter((c) => mine.includes(c)).sort(), [...mine].sort());
});
