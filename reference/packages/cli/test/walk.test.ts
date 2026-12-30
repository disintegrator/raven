/// <reference lib="dom" />
// Walking a line of inquiry (decisions 0014, 0017 and 0018), in a real browser on the page the real
// server gives: its panel the root of a tree of its own, its stops laid out after it as one line of
// panes, each note shown in the pane on its place, and the panel, Previous stop and Next stop going
// along them, on the small repository of notes.test.ts. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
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
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-walk-'));
const offline = async () => { throw new Error('offline'); };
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

// As in notes.test.ts: calc.go, 240 small functions one a line from line 3, every twelfth rewritten;
// note.go is new; go.mod is not part of the change.
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: 240 }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;

/** A file the change leaves alone, with a path as long as real ones get. */
const DEEP = 'internal/service/handlers/accounts/renewal/schedule_window.go';

type Rpc = <T>(method: string, input?: Record<string, unknown>) => Promise<T>;
async function open(): Promise<{ page: Page; rpc: Rpc }> {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false), [DEEP]: 'package renewal\n\nfunc Schedule() {}\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: offline } });
  servers.push(served);
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T,>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  await page.locator('[data-place="calc.go"] [data-line]').first().waitFor();
  return { page, rpc: (method, input = {}) => post(`/api/rpc/${method}`, { changeSetId: id, ...input }) };
}

const INQUIRY = {
  title: 'How the hundredth is counted', summary: 'It is counted by `f100`, which the change left alone.', author: 'An agent',
  stops: [
    { path: 'calc.go', line: 102, body: '`f100` returns its own number.' },
    { path: 'note.go', body: 'A new file: it only calls `f001`.' },
    { path: 'go.mod', line: 1, body: 'The module all of it is in.' },
  ],
};
const TRIP = 'section[data-pane]:not([data-pane="home"])';
const trip = (page: Page, name: string) => page.locator(TRIP, { has: page.locator(`[data-title]:text-is("${name}")`) });
/** Every side trip: its name and where it hangs from. */
const trips = (page: Page) => page.locator(TRIP).evaluateAll((els) => els.map((e) => [e.querySelector('[data-title]')!.textContent, e.querySelector('[data-from]')!.textContent]));
/** Every tree, top to bottom: its root's name, and which is your place. */
const roots = (page: Page) =>
  page.locator('[data-root]').evaluateAll((els) =>
    els.map((e) => `${e.querySelector('[data-title]')?.textContent ?? e.getAttribute('data-root')}${e.hasAttribute('data-place') ? ' (your place)' : ''}`),
  );
/** The notes in a pane: what each one's heading says, who wrote it, and its words. */
const notesIn = (pane: ReturnType<Page['locator']>) =>
  pane.locator('[data-note]').evaluateAll((els) => els.map((e) => [e.querySelector('[data-note-heading]')!.textContent, e.querySelector('[data-note-author]')!.textContent, e.querySelector('[data-prose]')!.textContent]));
/** The pane in focus: a side trip's name, or "your place". */
const focused = (page: Page) => page.evaluate(() => document.querySelector('section[data-pane][data-focus] [data-title]')?.textContent ?? (document.querySelector('[data-place][data-focus]') ? 'your place' : 'nothing'));
const focusOn = (page: Page, name: string) => page.waitForFunction((want) => (document.querySelector('section[data-pane][data-focus] [data-title]')?.textContent ?? (document.querySelector('[data-place][data-focus]') ? 'your place' : '')) === want, name);

test('a line of inquiry is walked on a tree of its own: its panel first, then its stops, its notes in them, from stop to stop', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('notes.put', INQUIRY);
  await page.locator('[data-inquiry]').waitFor();
  // The outline lists it, and no more: what it says is in its panel.
  assert.equal(await page.locator('[data-inquiries]').innerText(), `Lines of inquiry\n1\n${INQUIRY.title}\n3 stops`);

  // Walked: the panel starts a tree of its own, below the file you were in, and each stop follows it
  // as a pane, in their order. The panel's tree is your place, and the panel takes the focus. The file
  // stays where it was, and the outline still marks it.
  await page.locator('[data-inquiry]').click();
  await page.waitForFunction(() => document.querySelectorAll('section[data-pane]:not([data-pane="home"]) [data-note]').length === 3);
  assert.deepEqual(await roots(page), ['calc.go', 'How the hundredth is counted (your place)']);
  assert.deepEqual(await trips(page), [['calc.go:102', `from ${INQUIRY.title}`], ['note.go:1', 'from calc.go:102'], ['go.mod:1', 'from note.go:1']]);
  const url = new URL(page.url());
  assert.deepEqual([url.searchParams.get('file'), url.searchParams.get('tree')?.startsWith('/inquiry/'), !!url.searchParams.get('inquiry')], ['calc.go', true, true]);
  await focusOn(page, INQUIRY.title);
  // The view shows the panel at its left edge, its first stop beside it; the file's tree is another lane, out of view.
  await page.waitForFunction(() => {
    // What the outline docked over the canvas's left hides is not in view.
    const canvasBox = document.querySelector('[data-canvas]')!.getBoundingClientRect();
    const view = { left: Math.max(canvasBox.left, document.querySelector('[data-dock]')?.getBoundingClientRect().right ?? 0), right: canvasBox.right, top: canvasBox.top, bottom: canvasBox.bottom };
    const seen = (el: Element | null | undefined) => {
      if (!el) return 0;
      const r = el.getBoundingClientRect();
      const tall = Math.max(0, Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top));
      return tall < 100 ? 0 : Math.max(0, Math.min(r.right, view.right) - Math.max(r.left, view.left));
    };
    const pane = (title: string) => [...document.querySelectorAll('section[data-pane]')].find((e) => e.querySelector('[data-title]')?.textContent === title);
    const [file, panel, first] = [document.querySelector('[data-root="calc.go"]'), pane('How the hundredth is counted'), pane('calc.go:102')].map(seen);
    return file === 0 && panel! > 300 && first! > 300;
  });
  // The panel: the question, who began it, the summary as Markdown, and the stops.
  const panel = page.locator('[data-opening]');
  assert.equal(await panel.getByRole('heading', { level: 2 }).textContent(), INQUIRY.title);
  assert.equal(await panel.locator('[data-summary]').innerText(), 'It is counted by f100, which the change left alone.');
  assert.equal(await panel.locator('[data-summary] code').textContent(), 'f100');
  assert.deepEqual(await panel.locator('[data-stop]').allTextContents(), ['calc.go, line 102', 'note.go', 'go.mod, line 1']);

  const file = page.locator('[data-root="calc.go"]');
  assert.deepEqual(await notesIn(file), [['How the hundredth is counted, 1 of 3: line 102', 'An agent', 'f100 returns its own number.']]);
  // The line it is about is shown, and glows.
  assert.equal(await file.locator('[data-note]').evaluate((e) => (e.previousElementSibling as HTMLElement).dataset.n), '102');
  assert.deepEqual(await notesIn(trip(page, 'calc.go:102')), [['How the hundredth is counted, 1 of 3: line 102', 'An agent', 'f100 returns its own number.']]);
  // About a file as a whole: above its code, between the file's heading and its code.
  assert.deepEqual(await notesIn(trip(page, 'note.go:1')), [['How the hundredth is counted, 2 of 3: this file', 'An agent', 'A new file: it only calls f001.']]);
  assert.equal(await trip(page, 'note.go:1').locator('[data-note]').evaluate((e) => e.previousElementSibling!.hasAttribute('data-file-head')), true);
  // About a file the change left alone: under its line, in the pane on it.
  assert.deepEqual(await notesIn(trip(page, 'go.mod:1')), [['How the hundredth is counted, 3 of 3: line 1', 'An agent', 'The module all of it is in.']]);
  assert.equal(await trip(page, 'go.mod:1').locator('[data-note]').evaluate((e) => (e.previousElementSibling as HTMLElement).dataset.n), '1');

  // From the panel to its first stop, and from stop to stop: each note leads to the next and the one
  // before, the first back to the panel, and the pane on it takes the focus.
  await panel.getByRole('button', { name: 'Go to the first stop' }).click();
  await focusOn(page, 'calc.go:102');
  const first = trip(page, 'calc.go:102').locator('[data-note]');
  assert.deepEqual(await first.getByRole('button').allTextContents(), ['Remove', 'Back to the start', 'Next stop']);
  await first.getByRole('button', { name: 'Next stop, 2 of 3 of How the hundredth is counted' }).click();
  await focusOn(page, 'note.go:1');
  assert.deepEqual(await trip(page, 'note.go:1').locator('[data-note]').getByRole('button').allTextContents(), ['Remove', 'Previous stop', 'Next stop']);
  await trip(page, 'note.go:1').getByRole('button', { name: 'Next stop, 3 of 3 of How the hundredth is counted' }).click();
  await focusOn(page, 'go.mod:1');
  await trip(page, 'go.mod:1').getByRole('button', { name: 'Previous stop, 2 of 3 of How the hundredth is counted' }).click();
  await focusOn(page, 'note.go:1');
  // From the panel's list of stops.
  await panel.getByRole('button', { name: 'go.mod, line 1' }).click();
  await focusOn(page, 'go.mod:1');
  await first.getByRole('button', { name: `Back to the start of ${INQUIRY.title}` }).click();
  await focusOn(page, INQUIRY.title);
  // Escape goes to the root of the tree you are in: the panel.
  await panel.getByRole('button', { name: 'calc.go, line 102' }).click();
  await focusOn(page, 'calc.go:102');
  await page.locator('.raven-root').focus();
  await page.keyboard.press('Escape');
  await focusOn(page, INQUIRY.title);
  // Walked again, nothing opens twice.
  await page.locator('[data-inquiry]').click();
  await page.waitForTimeout(300);
  assert.deepEqual([await page.locator(TRIP).count(), await page.locator('[data-root]').count()], [3, 2]);

  // Written again by the agent: the panel says what it says now, and the panes that are open say
  // nothing that is no longer said.
  await rpc('notes.put', { ...INQUIRY, summary: 'It is **not** counted here. <img src="x" onerror="alert(1)">', stops: [{ path: 'calc.go', line: 14, endLine: 15, body: 'The first of the twelfths.' }] });
  await page.waitForFunction(() => document.querySelector('[data-root="calc.go"] [data-note-heading]')?.textContent === 'How the hundredth is counted, 1 of 1: lines 14 to 15');
  assert.equal(await page.locator(`${TRIP} [data-note]`).count(), 0);
  assert.deepEqual([await panel.locator('[data-summary] strong').textContent(), await panel.locator('[data-stop]').allTextContents()], ['not', ['calc.go, lines 14 to 15']]);
  // What an agent wrote is Markdown, never markup: raw HTML is shown as the text it is.
  assert.deepEqual([await panel.locator('[data-summary] img').count(), await panel.locator('[data-summary]').innerText()], [0, 'It is not counted here. <img src="x" onerror="alert(1)">']);

  // A `mermaid` block is a diagram the engine draws, of any kind. Markup in a label is Mermaid's: its
  // bold is kept, and anything else is dropped, never made an element.
  const fence = (s: string) => `\n\n\`\`\`mermaid\n${s}\n\`\`\``;
  // The engine refuses a summary with a diagram it cannot draw, but a pull request's description is
  // nobody's to refuse: here the engine is made to say one cannot be drawn, and the page shows its
  // source, with why.
  const why = "Parse error on line 2:\n  A-->\n------^\nExpecting 'NODE_STRING', got 'EOF'";
  await page.route('**/api/rpc/diagram.draw', async (route) => {
    if ((route.request().postDataJSON() as { source: string }).source.startsWith('graph TD')) await route.fulfill({ json: { error: why } });
    else await route.continue();
  });
  await rpc('notes.put', { ...INQUIRY, summary: `Drawn:${fence('graph LR\n  A["<img src=x onerror=alert(1)>"] --> B["<b>f100</b> & 1<2"]')}${fence('pie\n  "a": 1')}${fence('graph TD\n  A-->B')}` });
  await page.waitForFunction(() => document.querySelectorAll('[data-summary] [data-diagram] svg').length === 2);
  const diagram = panel.locator('[data-diagram] svg').first();
  assert.deepEqual([await diagram.locator('text').allTextContents(), await panel.locator('img, a, [onerror]').count()], [[' ', 'f100 & 1<2'], 0]);
  const failed = panel.locator('[data-diagram-source="failed"]');
  await failed.waitFor();
  assert.deepEqual([await failed.locator('pre').textContent(), await failed.locator('p').textContent()], ['graph TD\n  A-->B', why]);
  await page.unroute('**/api/rpc/diagram.draw');

  // Taken away from its panel: the outline lists it no more, its tree closes, and your place is the file again.
  await panel.getByRole('button', { name: 'Remove it from this review' }).click();
  await page.locator('[data-opening]').waitFor({ state: 'detached' });
  await page.locator('[data-place="calc.go"]').waitFor();
  assert.deepEqual([await page.locator('[data-inquiry]').count(), await page.locator(TRIP).count(), await roots(page)], [0, 0, ['calc.go (your place)']]);
  await page.waitForFunction(() => !new URL(location.href).searchParams.get('tree'));
  await page.close();
});

test("stops one after another down a file share its pane, each note drawn once with all its lines, and Next stop goes along it", { skip }, async () => {
  const { page, rpc } = await open();
  // Two stops one after the other in calc.go, the first longer than the lines around a place; then
  // one back up the file, which starts a pane of its own.
  await rpc('notes.put', { title: 'Two runs of calc.go', summary: 'Two runs.', author: 'An agent', numbered: true, stops: [
    { path: 'calc.go', line: 10, endLine: 70, body: 'The first run.' },
    { path: 'calc.go', line: 72, endLine: 80, body: 'The second run.' },
    { path: 'calc.go', line: 5, body: 'Back up.' },
  ] });
  await page.locator('[data-inquiry]').waitFor();
  await page.locator('[data-inquiry]').click();
  const shared = trip(page, 'calc.go:10');
  await shared.locator('[data-note]').nth(1).waitFor();
  assert.deepEqual(await trips(page), [['calc.go:10', 'from Two runs of calc.go'], ['calc.go:5', 'from calc.go:10']]);
  assert.deepEqual([(await notesIn(shared)).map((n) => n[2]), (await notesIn(trip(page, 'calc.go:5'))).map((n) => n[2])], [['The first run.', 'The second run.'], ['Back up.']]);
  // It shows every line of both stops, each note under the last of its lines.
  const lines = await shared.locator('[data-line][data-n]').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-n'))));
  assert.deepEqual([Math.min(...lines) <= 10, Math.max(...lines) >= 80], [true, true]);
  // Next stop from the first note stays in the pane, and brings the second stop into its view.
  const scroller = shared.locator('[data-scroller]').first();
  const before = await scroller.evaluate((el) => el.scrollTop);
  await shared.getByRole('button', { name: /^Next stop, 2 of 3/ }).click();
  const moved = await scroller.elementHandle();
  await page.waitForFunction(([el, was]) => (el as HTMLElement).scrollTop > (was as number), [moved, before] as const);
  assert.equal(await focused(page), 'calc.go:10');
  const inView = await shared.locator('[data-note]').nth(1).evaluate((el) => {
    const box = el.getBoundingClientRect();
    const view = el.closest('[data-scroller]')!.getBoundingClientRect();
    return box.top >= view.top && box.top < view.bottom;
  });
  assert.equal(inView, true, 'the second note is in view');
  // And on from there to the pane back up the file.
  await shared.getByRole('button', { name: /^Next stop, 3 of 3/ }).click();
  await focusOn(page, 'calc.go:5');
  await page.close();
});

test('every other tree can be closed, leaving a line of inquiry alone to share, and then it too', { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('notes.put', INQUIRY);
  await page.locator('[data-inquiry]').click();
  await trip(page, 'calc.go:102').waitFor();
  await page.keyboard.press('m');
  // The file's tree, the last file open, closes: your place moves to the line of inquiry's tree.
  await page.locator('section[data-root="calc.go"] [data-map-close]').click();
  await page.getByRole('region', { name: 'Notifications' }).getByText(/^Closed calc\.go\.$/).waitFor();
  await page.waitForFunction(() => !document.querySelector('section[data-root="calc.go"]'));
  assert.equal(await page.locator('[data-root]').count(), 1);
  await page.waitForFunction(() => new URL(location.href).searchParams.get('tree')?.startsWith('/inquiry/'));
  // A reload keeps it so: no file comes back.
  await page.waitForResponse((r) => r.url().includes('/api/rpc/canvas.set'), { timeout: 2000 }).catch(() => {});
  await page.reload();
  await trip(page, 'calc.go:102').waitFor();
  assert.equal(await page.locator('section[data-root="calc.go"]').count(), 0);
  // And the line of inquiry's tree closes too, leaving nothing.
  await page.locator('[data-root] [data-title]').first().click();
  await page.keyboard.press('m');
  await page.locator('[data-root] [data-map-close]').first().click();
  await page.locator('[data-nothing-open]').waitFor();
  assert.equal(await page.locator('[data-root]').count(), 0);
  await page.close();
});

test("a line of inquiry's tree goes just below the tree you were in, stays your place through a reload, and closes whole", { skip }, async () => {
  const { page, rpc } = await open();
  await rpc('notes.put', { title: 'Where the module is', summary: 'In `go.mod`.', author: 'An agent', stops: [{ path: 'go.mod', line: 1, body: 'Its name.' }, { path: 'calc.go', line: 14, body: 'A twelfth.' }] });
  await page.locator('[data-inquiry]').waitFor();
  await page.locator('[data-inquiry]').click();
  await focusOn(page, 'Where the module is');
  assert.deepEqual(await trips(page), [['go.mod:1', 'from Where the module is'], ['calc.go:14', 'from go.mod:1']]);
  // A place in a file of the change shows its note too.
  assert.deepEqual(await notesIn(trip(page, 'calc.go:14')), [['Where the module is, 2 of 2: line 14', 'An agent', 'A twelfth.']]);

  // Another file opened from the outline starts a tree below; walked from there, a line of inquiry
  // goes just below it, above the first one's.
  await page.locator('[data-file="note.go"]').click();
  await page.locator('[data-place="note.go"]').waitFor();
  assert.deepEqual(await roots(page), ['calc.go', 'Where the module is', 'note.go (your place)']);
  await rpc('notes.put', { title: 'What is new', summary: 'One file.', author: 'An agent', stops: [{ path: 'note.go', line: 4, body: 'It calls the first.' }] });
  await page.waitForFunction(() => document.querySelectorAll('[data-inquiry]').length === 2);
  await page.locator('[data-root="calc.go"] [data-file-head]').click();
  await page.locator('[data-place="calc.go"]').waitFor();
  await page.getByRole('button', { name: 'What is new, 1 stop' }).click();
  await focusOn(page, 'What is new');
  assert.deepEqual(await roots(page), ['calc.go', 'What is new (your place)', 'Where the module is', 'note.go']);
  assert.equal(new URL(page.url()).searchParams.get('file'), 'calc.go');

  // Reloaded, it is still your place, and the canvas is as it was.
  // The canvas is saved a moment after it changes.
  await page.waitForResponse((r) => r.url().includes('/api/rpc/canvas.set'), { timeout: 1800 }).catch(() => {});
  await page.reload();
  await page.locator('[data-opening]').first().waitFor();
  assert.deepEqual(await roots(page), ['calc.go', 'What is new (your place)', 'Where the module is', 'note.go']);

  // Close side trips, on a line of inquiry's tree, closes it whole: your place goes back to the file.
  await page.locator('[data-journey] [data-slot="menu-trigger"]').click();
  await page.getByRole('menuitem', { name: 'Close side trips' }).click();
  await page.locator('[data-place="calc.go"]').waitFor();
  assert.deepEqual(await roots(page), ['calc.go (your place)', 'Where the module is', 'note.go']);
  assert.equal(new URL(page.url()).searchParams.get('tree'), null);
  await page.close();
});

test('on a phone, the panel wraps to the width there is, and code keeps its columns, scrolling across instead', { skip }, async () => {
  const { page, rpc } = await open();
  await page.setViewportSize({ width: 390, height: 844 });
  await rpc('notes.put', { ...INQUIRY, stops: [...INQUIRY.stops, { path: DEEP, line: 3, body: 'A path as long as a real one wraps.' }], summary: `${INQUIRY.summary}\n\n\`\`\`go\nfunc f100() int { return 100 } // a line longer than a phone is wide, which scrolls\n\`\`\`\n\n| a | b |\n|---|---|\n| one | two |` });
  await page.getByRole('button', { name: 'Show the outline' }).click();
  await page.locator('[data-inquiry]').click();
  const panel = page.locator('[data-opening]');
  await panel.waitFor();
  // Nothing in the panel is wider than it: text and paths wrap, and the code block scrolls within it.
  assert.deepEqual(await panel.evaluate((o) => {
    const w = o.getBoundingClientRect().width;
    return [...o.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width > w + 1).map((e) => e.tagName);
  }), []);
  assert.deepEqual(await panel.evaluate((o) => { const pane = o.closest('[data-scroller]')!; return pane.scrollWidth <= pane.clientWidth; }), true, 'nothing reaches past the panel: its pane has nothing to scroll across to');
  const pre = panel.locator('pre');
  assert.ok(await pre.evaluate((e) => e.scrollWidth > e.clientWidth), 'the long line scrolls in its block');
  // The code of a file is not wrapped finer than 64 columns: its pane scrolls across.
  const code = trip(page, 'calc.go:102');
  const block = code.locator('section[data-path]');
  const [blockWidth, scroller] = await Promise.all([block.evaluate((e) => e.getBoundingClientRect().width), code.locator('[data-scroller]').evaluate((e) => [e.clientWidth, e.scrollWidth])]);
  assert.ok(blockWidth >= 64 * 0.6 * 12 + 104, `the file is ${blockWidth}px wide`);
  assert.ok(scroller[1]! > scroller[0]!, 'the pane scrolls across');
  await page.close();
});

test('Escape in a comment being written, or in find, is theirs alone: the canvas stays where it is', { skip }, async () => {
  const { page } = await open();
  await page.locator('[data-place] [data-name="f012"]').first().click();
  await trip(page, 'f012').locator('h3').first().waitFor();
  await focusOn(page, 'f012');

  // A comment begun in your place, while a side trip has the focus on the canvas.
  await page.keyboard.press('h');
  await focusOn(page, 'your place');
  await page.locator('[data-place] [data-line="add"][data-n="14"]').hover();
  await page.getByRole('button', { name: 'Comment on line 14', exact: true }).click();
  const composer = page.getByRole('form', { name: 'Comment on line 14' });
  await page.locator('.raven-root').focus();
  await page.keyboard.press('l');
  await focusOn(page, 'f012');
  await composer.getByRole('textbox').focus();
  await page.keyboard.press('Escape');
  await composer.waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'f012', 'Escape let the comment go, and did not go back to your place');

  // Find, likewise.
  await page.keyboard.press('/');
  const find = page.getByRole('search', { name: 'Find in this file' });
  await find.waitFor();
  await page.keyboard.press('Escape');
  await find.waitFor({ state: 'detached' });
  assert.equal(await focused(page), 'f012');
  // Outside them, Escape is the canvas's: back to your place.
  await page.keyboard.press('Escape');
  await focusOn(page, 'your place');

  // The header's Find opens find in your place, and goes back into its field once it is open.
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await find.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Find in this file');
  await page.locator('.raven-root').focus();
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Find in this file');
  await page.close();
});
