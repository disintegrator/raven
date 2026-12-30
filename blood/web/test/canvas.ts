// The canvas in Chrome, on the real host: side trips, lanes, the map, lookups, history.
//   bun test ./blood/web/test/canvas.ts --timeout 15000
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Session } from './open.ts';

const t = new Session();
beforeAll(() => t.start({ width: 1400, height: 800 }), 30_000);
afterAll(() => t.stop());
const { button, press, key, row, focused, panel, shot } = t;
const names = () => t.f.locator('.panel .head .name b').allTextContents();
/** A name in the code, pressed. */
const look = (text: string, name: string, within = focused()) => row(text, within).locator('.t a', { hasText: name }).first().click();
const inView = async (name: string) => {
  const box = (await panel(name).boundingBox())!;
  const view = (await t.f.locator('#pane').boundingBox())!;
  return box.x >= view.x - 1 && box.x + box.width <= view.x + view.width + 1;
};

test('a name pressed opens beside the code, joined to where it was', async () => {
  await look('return Hello(name) + "!!"', 'Hello');
  await panel('name: Hello').waitFor();
  await panel('name: Hello').getByRole('button', { name: 'greet/greet.go:4' }).waitFor();
  expect(await t.f.locator('.links path').count()).toBe(1);
  expect(await inView('name: Hello')).toBe(true);
  expect(await inView('file: greet/greet.go')).toBe(true);
  await shot('name');
});

test('unchanged files are searched when asked, and open read-only', async () => {
  await button('Look in unchanged files too').click();
  const use = panel('name: Hello').getByRole('button', { name: 'greet/use.go:5' });
  await use.waitFor();
  await use.click();
  await panel('place: ').waitFor();
  await row('return Hello("you")').waitFor();
  expect(await row('return Hello("you")').locator('.t1').textContent()).toBe('return');
  // It isn't in the change: nothing of the review can be written on it, but a note can.
  expect(await button(/^Comment/).count()).toBe(0);
  await button(/^Note/).waitFor();
  await shot('place');
});

test('a second trip from one panel starts a lane below, and keys go about', async () => {
  await press(/^greet\.go$/);
  await look('func Shout', 'Shout');
  await panel('name: Shout').waitFor();
  const [a, b] = [(await panel('name: Shout').boundingBox())!, (await panel('name: Hello').boundingBox())!];
  expect(a.x).toBe(b.x);
  expect(a.y).toBeGreaterThan(b.y + b.height);
  // The file spans both lanes, and stands beside the lower one too.
  expect((await panel('file: greet/greet.go').boundingBox())!.y).toBe(a.y);
  await key('K');
  await t.f.waitForFunction(() => document.querySelector('.focused .name b')!.textContent !== 'Shout');
  await key('h');
  expect(await focused().locator('.name b').textContent()).toBe('greet.go');
  await key('l');
  expect(await focused().locator('.name b').textContent()).toBe('Hello');
  await shot('lanes');
});

test('what is open is gone back to, not opened twice', async () => {
  await key('Escape');
  await key('Escape');
  await look('func Hello', 'Hello');
  expect(await panel('name: Hello').count()).toBe(1);
  expect((await names()).sort()).toEqual(['Hello', 'Shout', 'greet.go', 'use.go:5']);
});

test('the map shows everything, goes to a panel, and closes one with or without what it led to', async () => {
  await key('m');
  await t.f.locator('#pane.map').waitFor();
  const view = (await t.f.locator('#pane').boundingBox())!;
  for (const p of await t.f.locator('.panel').all()) {
    const box = (await p.boundingBox())!;
    expect(box.x >= view.x && box.y >= view.y && box.x + box.width <= view.x + view.width && box.y + box.height <= view.y + view.height).toBe(true);
  }
  await shot('map');
  await t.f.getByRole('button', { name: 'Close Shout' }).click();
  await panel('name: Shout').waitFor({ state: 'detached' });
  await t.f.locator('.card-name', { hasText: 'use.go:5' }).click();
  await t.f.locator('#pane:not(.map)').waitFor();
  expect(await focused().locator('.name b').textContent()).toBe('use.go:5');
  await key('h');
  await key('x'); // Hello alone: what it led to stays, one step in
  expect((await names()).sort()).toEqual(['greet.go', 'use.go:5']);
  expect(await panel('place: ').locator('.from').textContent()).toBe('from greet.go');
});

test('a file’s tree is taken over only when nothing was opened from it', async () => {
  await press(/^web\/page\.html/);
  await press(/^data\/large\.txt/);
  expect((await names()).sort()).toEqual(['greet.go', 'large.txt', 'use.go:5']);
});

test('the canvas comes back after a reload', async () => {
  await t.kept('large.txt beside the rest', (r) => Session.at(r)?.target.path === 'data/large.txt' && r.canvas.panels.length === 3);
  await t.load();
  await panel('place: ').waitFor();
  expect((await names()).sort()).toEqual(['greet.go', 'large.txt', 'use.go:5']);
  expect(await focused().locator('.name b').textContent()).toBe('large.txt');
  await row('row 10: the quick brown fox jumps').waitFor();
});

test('every tree closes, down to none', async () => {
  await key('x');
  expect(await focused().locator('.name b').textContent()).toBe('greet.go');
  await press(/^Close side trips/);
  expect(await names()).toEqual(['greet.go']);
  await key('x');
  await t.f.getByText('Nothing is open').waitFor();
  await press(/^greet\/greet\.go/);
  await row('func Hello').waitFor();
});

test('how a declaration came to be, and its commits', async () => {
  await focused().locator('.unit', { hasText: 'Hello' }).getByRole('button', { name: 'History' }).click();
  const history = panel('history: ');
  await history.getByText('2 commits shaped these lines').waitFor();
  await row('"Hey, "', history).first().waitFor();
  await shot('history');
  await history.getByRole('button', { name: /^#12/ }).click();
  const commit = panel('commit: ');
  await commit.getByRole('heading', { name: /^Greet people less loudly/ }).waitFor();
  await commit.getByRole('button', { name: /^greet\/greet\.go/ }).click();
  await row('"Hi, "', commit).waitFor();
  await shot('commit');
  await key('x');
  await key('x');
});

test('the history lane names the commit of each run of lines', async () => {
  await key('b');
  const lane = focused().locator('.lane .link');
  await lane.filter({ hasText: '#12' }).first().waitFor();
  expect(await row('"Hi, "').locator('.lane').textContent()).toBe('#12');
  await focused().getByText('This removed line was added in').first().waitFor();
  await shot('lane');
  await key('b');
  await lane.first().waitFor({ state: 'detached' });
});

test('widths: half, two thirds, all of it', async () => {
  const half = (await focused().boundingBox())!.width;
  const wider = (than: number) => t.f.waitForFunction((least) => document.querySelector('.focused')!.getBoundingClientRect().width > least, than);
  await key('w');
  await wider(half * 1.2);
  await key('w');
  await wider(half * 1.7);
  await key('w');
});

test('nothing went wrong unseen', () => { expect(t.noise).toEqual([]); });
