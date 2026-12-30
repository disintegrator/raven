// browser/pi.js by itself, in Pi's frame (frame.ts) on a real `raven host`: what it carries, what it lets
// the program around it say, and what it refuses. The page here is only something to call it with.
//   bun test ./agent/transport.ts
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { join } from 'node:path';
import { closeBrowser, noChrome, type Pane, pane } from './frame.ts';
import { anchor, clean, type Json, world, type World } from './world.ts';

setDefaultTimeout(60_000);
afterAll(async () => { await closeBrowser(); await clean(); });

const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../web/browser/pi.js')], target: 'browser', format: 'esm' });
const HTML = `<!doctype html><body><script type="module">
${await built.outputs[0]!.text()}
const heard = globalThis.heard = { lines: [], looks: [] };
globalThis.here = here();
connect({ line: (text) => heard.lines.push(JSON.parse(text)), look: (look) => heard.looks.push(look), closed() {} }).then((link) => { globalThis.link = link; });
</script>`;

const start = async (w: World, theme?: unknown) => {
  const p = await pane(w, { html: HTML, theme });
  await p.frame.waitForFunction(() => 'link' in globalThis);
  return p;
};
const lines = (p: Pane): Promise<Json[]> => p.frame.evaluate(() => (globalThis as Json).heard.lines);
const looks = (p: Pane): Promise<Json[]> => p.frame.evaluate(() => (globalThis as Json).heard.looks);
let last = 0;
async function say(p: Pane, command: object): Promise<Json> {
  const id = ++last;
  await p.frame.evaluate((line) => (globalThis as Json).link.send(line), JSON.stringify({ id, command }));
  const handle = await p.frame.waitForFunction((n) => (globalThis as Json).heard.lines.find((m: Json) => m.id === n), id);
  return handle.jsonValue();
}
const answer = (p: Pane, given: object): Promise<Json> => p.frame.evaluate((g) => (globalThis as Json).link.answer(g).then((review: Json) => ({ review }), (e: Error) => ({ error: e.message })), given);

const THEME = {
  dark: false, surface0: 'rgb(250, 240, 230)', surface1: '#fff', surface2: '#eee', border: '#ccc', foreground: 'oklch(0.3 0.05 60)', foregroundMuted: '#666', accent: '#06c', accentForeground: '#fff', statusSuccess: 'green', statusWarning: 'orange', statusDanger: 'red',
  fontUi: '"Host Sans", serif', uiFontSize: 16, codeLineHeight: 20, controlRadius: 0, shadow: '0 1px 3px color-mix(in oklch, black 20%, transparent)', later: 'unknown names are passed over',
};

test.skipIf(noChrome)('the page reads, writes, is told, and answers by way of the person', async () => {
  const w = world();
  const p = await start(w);
  expect(await p.frame.evaluate(() => [(globalThis as Json).here, (globalThis as Json).link.settings])).toEqual([true, { title: 'Raven', downloads: false, modals: false }]);
  const opened = (await say(p, { type: 'open' })).answer;
  const snapshot_id = opened.change.snapshot_id;
  expect(p.shown()).toBe(snapshot_id);
  expect((await say(p, { type: 'read_file', snapshot_id, path: 'greet.go' })).answer.file.head).toContain('hello');
  expect(await say(p, { type: 'read_file', snapshot_id, path: 'none' })).toMatchObject({ type: 'failed', code: 'not_found' });
  await say(p, { type: 'save_comment', snapshot_id, anchor: anchor(opened, 'Hi', 6), body: 'Why?' });

  p.person.agrees = false;
  expect(await answer(p, { decision: 'comment', snapshot_id })).toEqual({ error: 'Not sent.' });
  expect((await say(p, { type: 'open' })).answer.review.comments[0].sent).toBe(false);
  p.person.agrees = true;
  const { review } = await answer(p, { decision: 'comment', snapshot_id });
  expect(review.comments[0].sent).toBe(true);
  expect(p.sent).toHaveLength(1);
  expect(p.sent[0]).toContain('Why?');
  expect(await answer(p, { decision: 'comment', snapshot_id })).toEqual({ error: 'There are no comments to send.' });

  // What an agent does arrives by itself, and so does the checkout moving on.
  await p.host.ask('inquiry', { title: 'Q', summary: 'A', stops: [{ path: 'greet.go', body: 'x' }] });
  await p.frame.waitForFunction(() => (globalThis as Json).heard.lines.some((m: Json) => m.event?.type === 'review_changed' && m.event.review.inquiries.length === 1));
  w.write('greet.go', 'package a\n');
  await p.frame.waitForFunction(() => (globalThis as Json).heard.lines.some((m: Json) => m.event?.type === 'change_stale'));
  // Events have no id, so none passes for an answer.
  expect((await lines(p)).filter((m) => m.type === 'event' && 'id' in m)).toEqual([]);

  // Another base is another change, which the program around the page knows by its key.
  const other = (await say(p, { type: 'set_base', base: 'HEAD' })).answer;
  expect(p.shown()).toBe(other.change.snapshot_id);
  expect([...new Set(p.asked)].toSorted()).toEqual(['open', 'prepare', 'rpc raven.command', 'rpc raven.events', 'rpc review.setBase']);
  expect(p.errors).toEqual([]);
});

test.skipIf(noChrome)('trust is asked of the person, and a page that asks otherwise is refused', async () => {
  const p = await start(world());
  await say(p, { type: 'open' });
  p.person.agrees = false;
  expect(await say(p, { type: 'allow_tools', allow: true })).toMatchObject({ type: 'failed', message: 'Not allowed.' });
  expect(p.questions).toMatchObject([{ method: 'lsp.trust', input: { allowed: true, changeSetId: p.shown() } }]);
  p.person.agrees = true;
  expect((await say(p, { type: 'allow_tools', allow: false })).answer.type).toBe('servers');
});

test.skipIf(noChrome)('a theme is taken whole or not at all, and a font as a font', async () => {
  const p = await start(world(), THEME);
  const first = await p.frame.evaluate(() => (globalThis as Json).link.settings.look);
  expect(first.dark).toBe(false);
  expect(first.vars).toMatchObject({ surface0: THEME.surface0, uiFontSize: 16, controlRadius: 0, fontUi: '"Host Sans", serif' });
  expect(first.vars).not.toContainKey('later');
  expect(first.vars).not.toContainKey('fontMono');

  for (const bad of [
    { surface1: undefined }, { foreground: 'var(--x)' }, { accent: 'url(https://a.test)' }, { border: 'currentcolor' }, { border: 'inherit' }, { fontUi: 'x; color: red' },
    { shadow: '0 0 1px url(x)' }, { uiFontSize: 400 }, { uiFontSize: '16px' }, { codeLineHeight: Number.NaN }, { dark: 'yes' },
  ]) await p.say({ kind: 'raven.theme', theme: { ...THEME, ...bad } });
  await p.say({ kind: 'raven.theme', theme: null });
  await p.say({ kind: 'raven.other' });
  await p.say({ kind: 'raven.theme', theme: { ...THEME, dark: true, surface0: 'rgb(1, 2, 3)' } });
  await p.frame.waitForFunction(() => (globalThis as Json).heard.looks.length > 0);
  expect(await looks(p)).toMatchObject([{ dark: true, vars: { surface0: 'rgb(1, 2, 3)' } }]);

  // One that is no font is passed over; the look is said again once a font can be measured.
  await p.say({ kind: 'raven.font', family: 'Host Sans', weight: '400', base64: btoa('not a font') });
  await p.say({ kind: 'raven.font', family: 'Bad"; x', weight: '400', base64: btoa('x') });
  await p.say({ kind: 'raven.font', family: 'Host Sans', weight: '900 100', base64: btoa('x') });
  await Bun.sleep(300);
  expect(await looks(p)).toHaveLength(1);
  expect(p.asked.every((m) => m === 'rpc raven.events')).toBe(true);
});
