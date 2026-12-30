// A guided review in Chrome, on the real host: lines of inquiry, notes and what is asked under them, folds,
// and what is set up.
//   bun test ./blood/web/test/guide.ts --timeout 15000
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Session } from './open.ts';

const t = new Session();
beforeAll(() => t.start({ width: 1400, height: 800 }), 30_000);
afterAll(() => t.stop());
const { button, press, key, row, focused, panel, over, shot, agent, snapshot } = t;

test('an agent writes a line of inquiry, and the page hears of it without moving', async () => {
  const [, put] = await agent({
    type: 'put_inquiry', snapshot_id: await snapshot(), title: 'How is somebody greeted?', numbered: true,
    summary: 'By `Hello`, which **Shout** calls.\n\n```mermaid\nflowchart LR\n  A[Shout] --> B[Hello]\n```\n\n<script>alert(1)</script>',
    stops: [
      { path: 'greet/greet.go', lines: { start: 3, end: 6 }, body: 'The word is set in `Hello`.' },
      { path: 'greet/greet.go', lines: { start: 12, end: 14 }, body: 'Shout goes through it.' },
      { path: 'greet/use.go', lines: { start: 4, end: 6 }, body: 'So does a file nobody touched.' },
    ],
  });
  expect(put.type).toBe('answer');
  await button(/^Walk How is somebody greeted\?, 3 stops/).waitFor();
  expect(await focused().locator('.name b').textContent()).toBe('greet.go');
});

test('walking it opens its panel, then its stops along one lane', async () => {
  await press(/^Walk How is/);
  const top = panel('inquiry: How is somebody greeted?');
  await top.getByRole('heading', { name: 'How is somebody greeted?' }).waitFor();
  expect(await focused().locator('.name b').textContent()).toBe('How is somebody greeted?');
  await top.locator('.markdown strong', { hasText: 'Shout' }).waitFor();
  await top.locator('svg text', { hasText: 'Hello' }).waitFor();
  expect(await top.textContent()).toContain('<script>alert(1)</script>');
  expect(await panel('place: ').count()).toBe(2); // two stops going down one file share a panel
  expect((await top.boundingBox())!.x).toBeLessThan((await panel('place: greet.go').boundingBox())!.x);
  await shot('inquiry');
});

test('from stop to stop, each note once', async () => {
  await button('Go to the first stop').click();
  const first = panel('place: greet.go');
  await first.locator('.card.note', { hasText: '1 of 3' }).getByRole('button', { name: 'Next stop' }).click();
  await t.f.waitForFunction(() => document.querySelector('.focused .row.chosen')?.textContent?.includes('func Shout'));
  await first.locator('.card.note', { hasText: '2 of 3' }).getByRole('button', { name: 'Next stop' }).click();
  const last = panel('place: use.go');
  await last.locator('.card.note', { hasText: 'nobody touched' }).waitFor();
  await t.f.waitForFunction(() => document.querySelector('.focused .name b')?.textContent?.startsWith('use.go'));
  expect(await first.locator('.card.note').count()).toBe(2);
  expect(await last.locator('.card.note').count()).toBe(1);
  await shot('stop');
  await last.getByRole('button', { name: 'Back to the start' }).click();
  await t.f.waitForFunction(() => document.querySelector('.focused .name b')?.textContent?.startsWith('How is'));
});

test('a follow-up is asked under a note, answered there, and goes on', async () => {
  const note = panel('place: use.go').locator('.card.note');
  await note.getByRole('button', { name: 'Follow up' }).click();
  await t.f.locator('.draft textarea').fill('Is it `used`?');
  await button('Add question').click();
  await note.getByText('Not asked yet').waitFor();
  expect(await note.getByRole('button', { name: 'Follow up' }).count()).toBe(0); // one at a time
  await key('s');
  await button('Prepare questions').click();
  expect(await over().locator('.text pre').textContent()).toContain('So does a file nobody touched.');
  await button('Send').click();
  const [, taken] = await agent({ type: 'take' });
  await agent({ type: 'took', ticket: taken.answer.answer.ticket });
  await key('s');
  await note.getByText('Waiting for an answer').waitFor();
  await note.getByRole('button', { name: 'Ask again' }).waitFor();
  await agent({ type: 'reply', replies: [{ question: taken.answer.answer.questions[0].id, body: 'Yes, by *tests*.' }] });
  await note.locator('.reply em', { hasText: 'tests' }).waitFor();
  await note.getByRole('button', { name: 'Follow up' }).waitFor();
  await shot('follow-up');
});

test('the reviewer’s own note goes on the inquiry walked, and can be taken off', async () => {
  const place = panel('place: use.go');
  await row('return Hello("you")', place).locator('.n').last().click();
  await key('e');
  await t.f.locator('.draft textarea').fill('Mine, on `Use`.');
  await button('Add note').click();
  const mine = t.f.locator('.card.note', { hasText: 'Mine, on' }).first();
  expect(await mine.locator('.tag').textContent()).toBe('Rae Viewer');
  await mine.getByRole('button', { name: 'Remove' }).click();
  await mine.waitFor({ state: 'detached' });
});

test('a note that no longer fits says so', async () => {
  t.c.put('greet/use.go', 'package greet\n\nfunc Use() string { return "me" }\n');
  await button(/^Read again/).waitFor();
  await press(/^Read again/);
  await panel('inquiry: ').getByRole('button', { name: /changed since/ }).waitFor();
});

test('an inquiry goes with its panels', async () => {
  await button('Remove it from this review').click();
  await button(/^Walk How is/).waitFor({ state: 'detached' });
  expect(await panel('inquiry: ').count()).toBe(0);
});

test('lines an agent folded are one row that says why, and are not counted as read', async () => {
  await press(/^greet\/greet\.go/);
  const lines = (n: number) => ({ start: n, end: n });
  const [, done] = await agent({
    type: 'fold', snapshot_id: await snapshot(), folds: [
      { path: 'greet/greet.go', side: 'base', lines: lines(13), why: 'Only the mark, in `Shout`.' },
      { path: 'greet/greet.go', side: 'head', lines: lines(13), why: 'Only the mark, in `Shout`.' },
    ],
  });
  expect(done.type).toBe('answer');
  const fold = focused().locator('.fold');
  await fold.getByText('1 added and 1 removed, folded').waitFor();
  expect(await fold.locator('code').textContent()).toBe('Shout');
  expect(await row('+ "!!"').count()).toBe(0);
  await shot('fold');
  await fold.getByRole('button', { name: 'Show' }).click();
  await row('+ "!!"').waitFor();
  await focused().getByRole('button', { name: /^The changes, less/ }).or(focused().getByRole('button', { name: 'Focus', exact: true })).waitFor();
});

test('an agent asks for a view, and the reviewer has the last word', async () => {
  await agent({ type: 'show_as', view: 'file' });
  const chosen = (name: string) => focused().getByRole('button', { name, exact: true, pressed: true }).waitFor();
  await chosen('File');
  await focused().getByRole('button', { name: 'Diff', exact: true }).click();
  await chosen('Diff');
  await t.kept('the Diff view', (r) => r.view === 'diff' && Session.at(r)?.view === 'diff');
  await t.load();
  await chosen('Diff');
});

test('an agent points somewhere, and doesn’t move somebody who is writing', async () => {
  const place = { path: 'docs/moved.md', side: 'head', line: 4, column: 0 };
  await row('func Shout').locator('.n').first().click();
  await key('c');
  await t.page.keyboard.type('x');
  await agent({ type: 'go_to', snapshot_id: await snapshot(), place });
  await button(/^Go there/).waitFor();
  expect(await focused().locator('.name b').textContent()).toBe('greet.go');
  await button('Discard').click();
  await press(/^Go there/);
  await t.f.locator('.row.chosen', { hasText: 'Two' }).waitFor();
});

test('a skipped file says why, can be shown for this review, and a rule can be written and removed', async () => {
  await press(/^api\/client\.gen\.go, modified, skipped/);
  await focused().getByText('it says it is generated').waitFor();
  await button('Show it in this review').click();
  await row('func B() {}').waitFor();
  await key('Escape');
  await press(/^Rules/);
  await shot('rules');
  await over().getByRole('button', { name: 'As the rules say' }).click();
  await over().getByRole('button', { name: 'Show here' }).waitFor();
  await over().getByLabel('Files').fill('data/*.txt');
  await over().getByRole('button', { name: 'Add rule' }).click();
  await button(/^data\/large\.txt, modified, skipped/).waitFor();
  expect(readFileSync(join(t.c.repo, '.git/info/attributes'), 'utf8')).toContain('data/*.txt');
  await over().locator('.places li', { hasText: 'data/*.txt' }).last().getByRole('button', { name: 'Remove' }).click();
  await button(/^data\/large\.txt, modified$/).waitFor();
  await key('Escape');
});

test('another base, and back', async () => {
  await press(/^working files against/);
  await shot('bases');
  await over().getByLabel('Another').fill('HEAD~1');
  await over().getByRole('button', { name: 'Compare with it' }).click();
  await button(/^working files against HEAD~1/).waitFor();
  await over().getByRole('button', { name: 'Back to the usual one' }).click();
  await button(/^working files against main/).waitFor();
  await key('Escape');
});

test('what is refused is said aloud, and the button pressed keeps the focus', async () => {
  await press(/^working files against/);
  await over().getByLabel('Another').fill('no-such-branch');
  await over().getByRole('button', { name: 'Compare with it' }).focus();
  await key('Enter');
  await t.f.locator('#said[role="alert"]', { hasText: 'no-such-branch' }).waitFor({ state: 'attached' });
  expect(await t.f.evaluate(() => document.activeElement?.textContent)).toBe('Compare with it');
  await key('Escape');
  expect(await t.f.locator('#said').textContent()).toBe('');
});

test('the servers say how lookups stand', async () => {
  await press(/^Lookups/);
  await over().getByRole('heading', { name: 'Language servers' }).waitFor();
  await over().getByRole('button', { name: 'Read the settings and try again' }).waitFor();
  await shot('servers');
  await key('Escape');
});

test('nothing went wrong unseen', () => { expect(t.noise).toEqual([]); });
