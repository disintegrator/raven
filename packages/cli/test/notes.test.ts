/// <reference lib="dom" />
// Lines of inquiry written out in a review, in a real browser on a small repository: what an agent
// wrote shows under the lines it is about and is walked as a line of panes, and the reviewer adds
// notes of their own. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { defaultSettings } from '@raven/core';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const SHOTS = process.env.RAVEN_TEST_SHOTS;
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-notes-'));

let browser: Browser | undefined;
const servers: Served[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

// calc.go: 240 small functions, one a line, from line 3; the change rewrites every twelfth. Line 102
// (f100) is far from any change, so the diff folds it away unless something is said about it.
const fn = (i: number, changed = false) => `func f${String(i).padStart(3, '0')}() int { return ${changed ? i * 1000 : i} }`;
const calc = (changed: boolean) => `package app\n\n${Array.from({ length: 240 }, (_, k) => fn(k + 1, changed && (k + 1) % 12 === 0)).join('\n')}\n`;

async function open(name?: string): Promise<{ page: Page; rpc: <T>(method: string, input?: Record<string, unknown>) => Promise<T> }> {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'calc.go': calc(false) });
  repo.git('branch', 'base');
  if (name) repo.git('config', 'user.name', name);
  repo.commit('second', { 'calc.go': calc(true), 'note.go': 'package app\n\n// Note is new.\nfunc Note() int { return f001() }\n' });
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: 'Count by the thousand', port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings, gh: async () => { throw new Error('offline'); } } });
  servers.push(served);
  // As an agent's host reaches the review: through the same calls the page makes, with the page's key.
  const key = new URL(served.url).searchParams.get('t')!;
  const post = async <T>(path: string, body: unknown) => (await fetch(new URL(path, served.url), { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': key }, body: JSON.stringify(body) })).json() as Promise<T>;
  const { id } = await post<{ id: string }>('/api/open', { scope: 'all' });
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  await page.goto(served.url);
  await page.waitForSelector('.p-home .seg-h');
  return { page, rpc: (method, input = {}) => post(`/api/rpc/${method}`, { changeSetId: id, ...input }) };
}
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const INQUIRY = {
  title: 'How the hundredth is counted', summary: 'It is counted by `f100`, which the change left alone.\n\nThe change is in every twelfth.', author: 'An agent',
  stops: [
    { path: 'calc.go', line: 102, body: '`f100` returns its own number.' },
    { path: 'note.go', body: 'A new file: it only calls `f001`.' },
    { path: 'go.mod', line: 1, body: 'The module all of it is in.' },
  ],
};
/** Every note in a pane: what its heading says, who wrote it, and its words. */
const notes = (page: Page, pane: string) => page.$$eval(`${pane} .expl`, (els) => els.map((e) => [e.querySelector('.expl-h span:nth-child(2)')!.textContent, e.querySelector('.expl-h .muted')!.textContent, e.querySelector('.expl-b')!.textContent]));

test('what an agent writes out shows in the review as it arrives, and is walked as a line of panes', { skip }, async () => {
  const { page, rpc } = await open();
  assert.equal(await page.locator('.p-out .iq').count(), 0);

  // The agent writes; the page hears of it within moments, and says so.
  await rpc('notes.put', INQUIRY);
  await page.waitForSelector('.p-out .iq');
  assert.equal(await page.textContent('.toast'), 'An agent wrote out a line of inquiry: "How the hundredth is counted". It is at the top of the outline.');
  assert.deepEqual(await page.$$eval('.p-out .iq', (els) => els.map((e) => [...e.children].map((c) => c.textContent))), [['How the hundredth is counted', '3 stops']]);

  // Walked: the first stop is in a file of the change, which becomes your place; the others are a line of panes from it.
  await page.click('.p-out .iq');
  await page.waitForSelector('.p-home[data-root="calc.go"] .expl');
  await page.waitForFunction(() => document.querySelectorAll('.plane .pane.trip .expl').length === 2);
  assert.deepEqual(await page.$$eval('.plane .pane.trip', (els) => els.map((e) => [e.querySelector('.ttl2')!.textContent, e.querySelector('.pane-h .from')!.textContent])), [['note.go:1', 'from calc.go'], ['go.mod:1', 'from note.go:1']]);
  // The outline says what it adds up to, in the agent's name, and lists the stops.
  assert.equal(await page.textContent('.p-out .iq-b .muted'), 'Begun by An agent. It explains; it asks nothing of anybody.');
  assert.deepEqual(await page.$$eval('.p-out .iq-s p', (els) => els.map((p) => [p.textContent, [...p.querySelectorAll('code')].map((c) => c.textContent)])), [['It is counted by f100, which the change left alone.', ['f100']], ['The change is in every twelfth.', []]]);
  assert.deepEqual(await page.$$eval('.p-out .iq-l li', (els) => els.map((e) => e.textContent)), ['calc.go:102', 'note.go', 'go.mod:1']);

  // The note stands under its line, which the diff now shows with the lines around it, as it does a changed one.
  const HOME = '.p-home[data-root="calc.go"]';
  assert.deepEqual(await notes(page, HOME), [['How the hundredth is counted, 1 of 3: line 102', 'An agent', 'f100 returns its own number.']]);
  assert.deepEqual(await page.$eval(`${HOME} .expl`, (e) => [(e.previousElementSibling as HTMLElement).dataset.n, (e.previousElementSibling as HTMLElement).classList.contains('context'), e.querySelector('.expl-b code')!.textContent]), ['102', true, 'f100']);
  assert.deepEqual(await page.$$eval(`${HOME} .fb .ln`, (els) => els.map((e) => Number(e.dataset.n)).filter((n) => n >= 97 && n <= 107)), [97, 98, 99, 100, 101, 102, 103, 104, 105, 107], 'the change at 98 keeps lines up to 101, the note at 102 those up to 105; 106 is still folded');
  // About a file as a whole: above its code. About a file the change left alone: under its line, in the pane on it.
  const trip = (name: string) => `.plane .pane.trip:has(.ttl2:text-is("${name}"))`;
  assert.deepEqual(await notes(page, trip('note.go:1')), [['How the hundredth is counted, 2 of 3: this file', 'An agent', 'A new file: it only calls f001.']]);
  assert.equal(await page.$eval(`${trip('note.go:1')} .fb`, (fb) => fb.children[1]!.className), 'expl', 'between the file\'s heading and its code');
  assert.deepEqual(await notes(page, trip('go.mod:1')), [['How the hundredth is counted, 3 of 3: line 1', 'An agent', 'The module all of it is in.']]);
  await shot(page, 'notes-1-walked');

  // From stop to stop: each note leads to the next and the one before.
  assert.deepEqual(await page.$$eval(`${HOME} .expl-f button`, (els) => els.map((b) => b.textContent)), ['Next stop']);
  await page.click(`${HOME} .expl-f button`);
  await page.waitForFunction(() => document.querySelector('.plane .pane.focus .ttl2')?.textContent === 'note.go:1');
  assert.deepEqual(await page.$$eval(`${trip('note.go:1')} .expl-f button`, (els) => els.map((b) => b.textContent)), ['Previous stop', 'Next stop']);
  await page.click(`${trip('note.go:1')} .expl-f button:text-is("Next stop")`);
  await page.waitForFunction(() => document.querySelector('.plane .pane.focus .ttl2')?.textContent === 'go.mod:1');
  // Walked again, nothing opens twice.
  await page.click('.p-out .iq');
  assert.equal(await page.locator('.plane .pane.trip').count(), 2);

  // Written again by the agent, it is replaced where it stands: one stop now.
  await rpc('notes.put', { ...INQUIRY, stops: [{ path: 'calc.go', line: 14, endLine: 15, body: 'The first of the twelfths.' }] });
  await page.waitForFunction(() => document.querySelector('.p-out .iq .fs')?.textContent === '1 stop');
  await page.waitForFunction(() => document.querySelector('.p-home[data-root="calc.go"] .expl-h span:nth-child(2)')?.textContent === 'How the hundredth is counted, 1 of 1: lines 14 to 15');
  assert.equal(await page.locator('.plane .pane.trip .expl').count(), 0, 'the panes that are open say nothing that is no longer said');
  // It explains, and is no part of the review's answer: there is still no comment to send.
  assert.equal(await page.textContent('.acts .btn:last-child .count'), '0');
});

test('the reviewer writes notes of their own, signed with their name, and takes notes away', { skip }, async () => {
  // The name git signs this person's commits with is the name on their notes.
  const me = 'Rae Reviewer';
  const { page, rpc } = await open(me);
  await page.click('.fr[data-file="calc.go"]');
  await page.waitForSelector('.p-home[data-root="calc.go"] .fb .ln');
  const HOME = '.p-home[data-root="calc.go"]';
  const write = async (line: number, body: string) => {
    await page.hover(`${HOME} .ln[data-n="${line}"]:not(.remove)`);
    await page.click(`${HOME} .ln[data-n="${line}"]:not(.remove) .cbtn`);
    await page.fill('.composer textarea', body);
    await page.click('.composer .asnote');
  };

  // With nothing being walked, a note begins the reviewer's own line of inquiry, called Notes.
  await write(14, 'A thousand `f012`s.');
  await page.waitForSelector(`${HOME} .expl`);
  assert.deepEqual(await notes(page, HOME), [['Notes, 1 of 1: line 14', me, 'A thousand f012s.']]);
  assert.equal(await page.locator('.composer').count(), 0);
  assert.equal(await page.textContent('.p-out .iq-b .muted'), `Begun by ${me}. It explains; it asks nothing of anybody.`);
  // It is kept as a note, not as a comment: nothing is waiting to be sent.
  assert.deepEqual([await page.textContent('.acts .btn:last-child .count'), (await rpc<{ comments: unknown[] }>('review.get')).comments.length], ['0', 0]);

  // While an agent's inquiry is being walked, a note goes on that one, under the reviewer's name.
  await rpc('notes.put', INQUIRY);
  await page.waitForFunction(() => document.querySelectorAll('.p-out .iq').length === 2);
  await page.click('.p-out .iq:has(.fn:text-is("How the hundredth is counted"))');
  await page.waitForFunction(() => document.querySelectorAll('.plane .pane.trip .expl').length === 2);
  await write(26, 'And the second.');
  await page.waitForFunction(() => document.querySelectorAll('.p-home[data-root="calc.go"] .expl').length === 3);
  assert.deepEqual(await notes(page, HOME), [
    ['Notes, 1 of 1: line 14', me, 'A thousand f012s.'],
    ['How the hundredth is counted, 4 of 4: line 26', me, 'And the second.'],
    ['How the hundredth is counted, 1 of 4: line 102', 'An agent', 'f100 returns its own number.'],
  ]);
  const kept = await rpc<{ inquiries: Array<{ title: string; author: string; stops: Array<{ author?: string }> }> }>('notes.get');
  assert.deepEqual(kept.inquiries.map((q) => [q.title, q.author, q.stops.map((s) => s.author ?? null)]), [['Notes', me, [me]], ['How the hundredth is counted', 'An agent', [null, null, null, me]]]);
  await shot(page, 'notes-2-own');

  // One note is taken away, then a whole line of inquiry; the last note of one takes it along.
  await page.click(`${HOME} .expl:has-text("And the second.") .expl-h button`);
  await page.waitForFunction(() => document.querySelectorAll('.p-home[data-root="calc.go"] .expl').length === 2);
  await page.click('.p-out .iq-b button:text-is("Remove it from this review")');
  await page.waitForFunction(() => document.querySelectorAll('.p-out .iq').length === 1);
  await page.click(`${HOME} .expl .expl-h button`);
  await page.waitForFunction(() => document.querySelectorAll('.p-out .iq').length === 0);
  assert.deepEqual((await rpc<{ inquiries: unknown[] }>('notes.get')).inquiries, []);
});
