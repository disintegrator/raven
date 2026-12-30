/// <reference lib="dom" />
// The review's page as raven host gives it, in Chrome, in a frame like the one its host shows it in: no
// origin of its own, nothing it may call, and one port for everything. The page around it stands in
// for the host's: it forwards what the frame asks to a real `raven host`, and sends an answer only when
// the "reviewer" agrees. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import type { ChangeSetSummary, Inquiry } from '@raven/protocol';
import { DARK_THEME, LIGHT_THEME, type HostTheme } from '@raven/ui';
import { chromium, type Browser, type Frame, type FrameLocator, type Page } from 'playwright-core';
import { hostIn, stopHosts, type Host } from './hosting.ts';
import { repository, world } from './world.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const WAIT = { timeout: 10_000 };

let browser: Browser | undefined;
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  stopHosts();
  await browser?.close();
});

interface Shown {
  p: Page; frame: FrameLocator; h: Host; sent: string[]; asked: string[]; agree: { yes: boolean };
  /** The frame's own page, to look at what no locator shows. */
  inside: Frame;
  /** Says something on the port that answers nothing. A font's bytes go as base64 and arrive as they are. */
  say(message: unknown): Promise<void>;
}
interface Look { theme?: unknown; colorScheme?: 'light' | 'dark'; change?: (repo: ReturnType<typeof repository>) => void }
async function shown({ theme, colorScheme = 'dark', change }: Look = {}): Promise<Shown> {
  const repo = repository();
  repo.git('branch', '-f', 'main', 'base');
  change?.(repo);
  const h = hostIn(await world('', false), repo.dir);
  const { html } = await h.ask<{ html: string }>('frame');
  const p = await browser!.newPage({ viewport: { width: 1200, height: 800 }, colorScheme });
  p.setDefaultTimeout(WAIT.timeout);
  p.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  const sent: string[] = [];
  const asked: string[] = [];
  const agree = { yes: true };
  await p.exposeFunction('toHost', async (method: string, input: object) => {
    asked.push(method);
    try {
      if (method !== 'prepare') return { result: await h.ask(method, input) };
      const { ticket, text } = await h.ask<{ ticket: string; text: string }>('prepare', input);
      if (!agree.yes) return { error: 'Not sent.' };
      sent.push(text);
      return { result: await h.ask('ack', { ticket }) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  });
  // As its host serves it: from an address of the host's, in a sandbox that is not that address's origin.
  await p.route('http://host.test/**', (route) => new URL(route.request().url()).pathname === '/frame'
    ? route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'" }, body: html })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style><body></body>' }));
  await p.goto('http://host.test/');
  await p.evaluate((given) => {
    const el = document.createElement('iframe');
    el.setAttribute('sandbox', 'allow-scripts allow-forms');
    addEventListener('message', (e) => {
      if (e.source !== el.contentWindow || e.origin !== 'null' || (e.data as { kind?: string }).kind !== 'raven.ready') return;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = async ({ data }: MessageEvent<{ id: number; method: string; input: object }>) => {
        port1.postMessage({ id: data.id, ...(await (window as unknown as { toHost(m: string, i: object): Promise<object> }).toHost(data.method, data.input)) });
      };
      (window as unknown as { port: MessagePort }).port = port1;
      el.contentWindow!.postMessage({ kind: 'raven.connect', version: 1, ...given }, '*', [port2]);
    });
    el.src = '/frame';
    document.body.append(el);
  }, theme === undefined ? {} : { theme });
  const frame = p.frameLocator('iframe');
  await frame.locator('h1').filter({ hasText: 'feature' }).waitFor();
  const say = (message: unknown) => p.evaluate((said) => {
    const base64 = (said as { base64?: string } | null)?.base64;
    (window as unknown as { port: MessagePort }).port.postMessage(base64 === undefined ? said : { ...(said as object), bytes: Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer });
  }, message);
  return { p, frame, h, sent, asked, agree, inside: p.frames()[1]!, say };
}

/** A host's look unlike either of raven's own, in the colours and lengths a host works out. */
const LOOK: HostTheme = {
  ...LIGHT_THEME, surface0: 'rgb(250, 240, 230)', foreground: 'oklch(0.3 0.05 60)', fontUi: '"Host Sans", Georgia, serif', fontMono: '"Host Mono", monospace',
  uiFontSize: 16, smallFontSize: 14, codeFontSize: 14, codeLineHeight: 20, controlHeight: 32, smallControlHeight: 24, controlRadius: 3, panelRadius: 9,
  controlGap: 4, controlPadding: 8, contentGap: 8, shadow: '0 1px 3px color-mix(in oklch, black 20%, transparent)',
};

/** The same with text at another size, as Pi's own setting gives it: and a background to know it by. */
const sized = (scale: number): HostTheme => ({
  ...LOOK, surface0: `rgb(${Math.round(scale * 50)}, 2, 3)`,
  ...Object.fromEntries(Object.entries(LOOK).filter(([k, v]) => typeof v === 'number' && /Size|Height/.test(k)).map(([k, v]) => [k, (v as number) * scale])),
});

/** How the page is painted, and what the app's own parts make of the theme. */
const painted = (inside: Frame) => inside.evaluate(() => {
  const of = (selector: string) => getComputedStyle(document.querySelector(selector)!);
  const [page, body, app, line] = [of('html'), of('body'), of('.raven-root > div'), of('[data-place] [data-line]')];
  return {
    background: [page.backgroundColor, body.backgroundColor, app.backgroundColor], scheme: app.colorScheme,
    ui: [app.fontFamily, app.fontSize], code: [line.fontFamily, line.fontSize, line.lineHeight],
  };
});
/** Waits until the page has this background: every message before the one that gave it has been read by then. */
const until = (inside: Frame, background: string) => inside.waitForFunction((b) => getComputedStyle(document.body).backgroundColor === b, background, WAIT);

test('the review is read, commented on and answered to the conversation, which asks first', { skip }, async () => {
  const { p, frame, h, sent, asked, agree } = await shown();
  assert.equal(await frame.getByRole('button', { name: 'Share' }).count(), 0, 'its host saves no files');
  assert.equal(await frame.getByText('is waiting for your answer').count(), 0, 'nobody waits: the answer goes there at once');

  const { id: changeSetId } = await h.ask<ChangeSetSummary>('open');
  // Written through the form, which a frame that may not submit forms would drop.
  await frame.getByRole('button', { name: 'Comment on line 5', exact: true }).click();
  await frame.getByRole('textbox', { name: 'Comment on line 5' }).fill('Why twice?');
  await frame.getByRole('button', { name: 'Add comment on line 5' }).click();
  await frame.getByText('Your comment, not sent yet').waitFor();

  await frame.getByRole('button', { name: /^Comments/ }).click();
  const sheet = frame.getByRole('dialog', { name: 'Your answer' });
  await sheet.getByText('This comment goes to this conversation, once you have seen what is sent. The review stays open.').waitFor();
  agree.yes = false;
  await sheet.getByRole('button', { name: 'Send 1 comment' }).click();
  await frame.getByText('Not sent.', { exact: true }).waitFor();
  const comments = async () => (await h.ask<{ comments: Array<{ sent: boolean }> }>('rpc', { method: 'review.get', input: { changeSetId } })).comments.map((c) => c.sent);
  assert.deepEqual(await comments(), [false]);
  agree.yes = true;
  await sheet.getByRole('button', { name: 'Send 1 comment' }).click();
  await frame.getByText('Sent 1 comment to this conversation.').waitFor();
  assert.deepEqual(await comments(), [true]);
  assert.match(sent[0]!, /Why twice\?/);
  assert.deepEqual([...new Set(asked)].filter((m) => !['open', 'rpc', 'prepare'].includes(m)), [], 'the frame asks for nothing else');
  await p.close();
});

test('in a narrow pane every button of the header is in sight', { skip }, async () => {
  const { p, frame, inside, say } = await shown();
  await p.setViewportSize({ width: 370, height: 800 });
  const comments = frame.getByRole('button', { name: /^Comments/ });
  const inSight = async (height: number) => {
    for (const button of [comments, frame.getByRole('button', { name: /^Lookups/ })]) {
      const box = (await button.boundingBox())!;
      assert.ok(box.x >= 0 && box.x + box.width <= 370, `from ${box.x}, ${box.width} wide`);
      assert.equal(box.height, height);
    }
  };
  await inSight(26);
  await say({ kind: 'raven.theme', theme: LOOK });
  await until(inside, LOOK.surface0);
  await inSight(24);
  await comments.click();
  await frame.getByRole('dialog', { name: 'Your answer' }).waitFor();
  await p.close();
});

test('in a narrow pane a comment and a follow-up can be written, whatever the size of the text', { skip }, async () => {
  const { p, frame, h, inside, say } = await shown();
  const q = await h.ask<Inquiry>('inquiry', { title: 'What is Two?', summary: 'Twice One.', stops: [{ path: 'a.go', line: 5, body: 'It adds One twice.' }] });
  await p.setViewportSize({ width: 370, height: 800 });
  await frame.locator(`[data-note="${q.stops[0]!.id}"]`).getByRole('button', { name: /^Follow up/ }).click();
  await frame.getByRole('button', { name: 'Comment on line 5', exact: true }).click();
  const outOfSight = () => inside.evaluate(() => {
    const scroller = document.querySelector('[data-place] [data-scroller]')!;
    const { left } = scroller.getBoundingClientRect();
    // What is under a line, and what stands above and below the code: none of it may need the code's scrolling across.
    const parts = '[data-composer], [data-composer] *, [data-followup-form], [data-followup-form] *, [data-place] > header *';
    const buttons = [...scroller.querySelectorAll('button')].filter((b) => /^(Previous|Next|Mark viewed and continue)$/.test(b.textContent));
    return [...document.querySelectorAll(parts), ...buttons].filter((e) => {
      const box = e.getBoundingClientRect();
      // Its label is for a screen reader, one pixel wide and cut to nothing.
      return box.width > 1 && (box.left < left || box.right > left + scroller.clientWidth);
    }).map((e) => `${e.tagName} ${e.textContent}`);
  });
  assert.equal(await frame.locator('[data-composer] button').count(), 3);
  assert.equal(await frame.locator('[data-followup-form] button').count(), 2);
  assert.deepEqual(await outOfSight(), []);
  for (const scale of [1, 1.1, 1.25]) {
    const theme = sized(scale);
    await say({ kind: 'raven.theme', theme });
    await until(inside, theme.surface0);
    assert.deepEqual(await outOfSight(), [], `with text at ${scale}`);
  }
  await frame.getByRole('textbox', { name: 'Comment on line 5' }).fill('Why twice?');
  await frame.getByRole('button', { name: 'Add comment on line 5' }).click();
  await frame.getByText('Your comment, not sent yet').waitFor();
  await p.close();
});

test('line numbers of four digits stay in their columns when the text is large', { skip }, async () => {
  const lines = Array.from({ length: 1200 }, (_, i) => `// ${i + 1}`);
  const { p, inside, say } = await shown({
    change: (repo) => {
      repo.commit('long', { 'a.go': `package app\n${lines.join('\n')}\n` });
      repo.git('branch', '-f', 'main', 'HEAD');
      repo.write({ 'a.go': `package app\n${lines.with(1100, '// changed').join('\n')}\n` });
    },
  });
  for (const scale of [1, 1.5, 3]) {
    const theme = sized(scale);
    await say({ kind: 'raven.theme', theme });
    await until(inside, theme.surface0);
    const { seen, cut } = await inside.evaluate(() => {
      const numbers = [...document.querySelectorAll('[data-place] [data-line] > *')].filter((e) => /^\d{4}$/.test(e.textContent));
      const out = numbers.filter((e) => {
        const text = document.createRange();
        text.selectNodeContents(e);
        const [t, cell] = [text.getBoundingClientRect(), e.getBoundingClientRect()];
        return t.left < cell.left || t.right > cell.right;
      });
      return { seen: numbers.length, cut: out.map((e) => e.textContent) };
    });
    assert.ok(seen >= 12, `${seen} numbers`);
    assert.deepEqual(cut, [], `with text at ${scale}`);
  }
  await p.close();
});

test('follow-ups are asked of the conversation, and the reply shows', { skip }, async () => {
  const { p, frame, h, sent } = await shown();
  const { id: changeSetId } = await h.ask<ChangeSetSummary>('open');
  const q = await h.ask<Inquiry>('inquiry', { title: 'What is Two?', summary: 'Twice One.', stops: [{ path: 'a.go', line: 5, body: 'It adds One twice.' }] });
  await h.ask('rpc', { method: 'threads.write', input: { changeSetId, on: { inquiry: q.id }, body: 'Why not double it?' } });
  await frame.getByText('You have 1 follow-up to ask. It goes to this conversation, once you have seen what is sent.').waitFor();
  await frame.getByRole('button', { name: 'Ask 1 follow-up' }).click();
  await frame.getByText('Asked 1 follow-up: this conversation has it.').waitFor();
  const id = /### Follow-up (\w+):/.exec(sent[0]!)![1]!;
  await h.ask('reply', { replies: [{ id, body: 'It could.' }] });
  await frame.getByText(/An agent replied to your follow-up/).first().waitFor();
  await p.close();
});

test("the page looks as its host says from the first, and follows it live with a draft under way", { skip }, async () => {
  const { p, frame, inside, asked, say } = await shown({ theme: LOOK, colorScheme: 'dark' });
  assert.deepEqual(await painted(inside), {
    background: [LOOK.surface0, LOOK.surface0, 'rgb(250, 250, 250)'], scheme: 'light',
    ui: ['"Host Sans", Georgia, serif', '16px'], code: ['"Host Mono", monospace', '14px', '20px'],
  });

  await frame.getByRole('button', { name: 'Comment on line 5', exact: true }).click();
  const draft = frame.getByRole('textbox', { name: 'Comment on line 5' });
  await draft.fill('Half a thought');
  const opened = () => asked.filter((m) => m === 'open').length;
  const before = opened();
  // Mostly without a wish of its own: what a theme no longer names goes back to what it is without one.
  const next = { ...DARK_THEME, surface0: 'rgb(10, 20, 30)', codeFontSize: 18, codeLineHeight: 30 };
  await say({ kind: 'raven.theme', theme: next });
  await until(inside, next.surface0);
  const now = await painted(inside);
  assert.deepEqual([now.background, now.scheme], [[next.surface0, next.surface0, 'rgb(30, 33, 32)'], 'dark']);
  assert.equal(now.ui[1], '13px');
  assert.deepEqual(now.code.slice(1), ['18px', '30px']);
  assert.equal(await draft.inputValue(), 'Half a thought');
  assert.ok(await draft.evaluate((e) => e === document.activeElement), 'the draft is still being written');

  // Its host has said how it looks: the system's theme is not asked any more.
  await p.emulateMedia({ colorScheme: 'light' });
  assert.equal((await painted(inside)).background[0], next.surface0);
  assert.equal(opened(), before, 'the change is not read again');
  assert.deepEqual([...new Set(asked)].filter((m) => !['open', 'rpc'].includes(m)), [], 'raven hears nothing of it');
  await p.close();
});

test('what is no theme changes nothing, and without one the page follows the system', { skip }, async () => {
  const { p, inside, say } = await shown({ theme: { ...LOOK, border: undefined }, colorScheme: 'light' });
  const plain = await painted(inside);
  assert.deepEqual([plain.background[0], plain.scheme, plain.ui[1]], ['rgb(255, 255, 255)', 'light', '13px']);
  await p.emulateMedia({ colorScheme: 'dark' });
  await until(inside, 'rgb(24, 27, 26)');
  assert.equal((await painted(inside)).scheme, 'dark');

  await say({ kind: 'raven.theme', theme: LOOK });
  await until(inside, LOOK.surface0);
  await inside.evaluate(() => {
    const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
    new MutationObserver(() => seen.push(document.body.style.backgroundColor)).observe(document.body, { attributes: true, attributeFilter: ['style'] });
  });
  const wrong: Array<[string, unknown]> = [
    ['surface1', 'var(--other)'], ['surface1', 'url(https://elsewhere.test/)'], ['surface1', 'inherit'], ['surface1', 'currentcolor'], ['surface1', 'light-dark(red, blue)'],
    ['surface1', 'red; color: blue'], ['surface1', 'reddish'], ['surface1', ''], ['surface1', 1], ['dark', 'yes'], ['fontUi', 'initial'], ['fontMono', 'a, b)'], ['fontUi', `"${'a'.repeat(600)}"`],
    ['shadow', '0 0 4px var(--other)'], ['shadow', 'large'], ['uiFontSize', 3], ['uiFontSize', '16px'], ['codeLineHeight', 161], ['panelRadius', -1], ['contentGap', Number.NaN], ['controlHeight', null],
  ];
  for (const [name, value] of wrong) await say({ kind: 'raven.theme', theme: { ...LOOK, surface0: 'rgb(255, 0, 0)', [name]: value } });
  for (const message of [null, 'raven.theme', {}, { kind: 'raven.theme' }, { kind: 'raven.theme', theme: [] }, { kind: 'raven.other', theme: LOOK }, { id: 0, result: 1 }]) await say(message);
  const last = { ...LOOK, surface0: 'rgb(1, 2, 3)', unknown: 'left out' };
  await say({ kind: 'raven.theme', theme: last });
  await until(inside, last.surface0);
  assert.deepEqual(await inside.evaluate(() => (window as unknown as { seen: string[] }).seen), [last.surface0], 'only the last of them was one');
  await p.close();
});

test('a font its host gives is one the page can use, twice at most, and a broken one does no harm', { skip }, async () => {
  const { p, inside, say } = await shown({ theme: LOOK });
  // A small font at hand: the icons of the browser driver's own pages.
  const [file] = globSync('../../../node_modules/playwright-core/lib/vite/recorder/assets/codicon*.ttf', { cwd: import.meta.dirname });
  const base64 = readFileSync(new URL(file!, import.meta.url)).toString('base64');
  const font = { kind: 'raven.font', family: 'Host Sans', weight: '200 800', base64 };
  for (const wrong of [{ family: 'a;b' }, { family: 1 }, { weight: '800 200' }, { weight: 'bold' }, { weight: '0' }, { base64: '' }, { base64: btoa('x'.repeat(256 * 1024 + 1)) }]) await say({ ...font, ...wrong });
  await say({ kind: 'raven.font', family: 'Host Sans', weight: '400', bytes: 'none' });
  await say({ ...font, family: 'Broken', base64: btoa('no font') });
  await say(font);
  await say({ ...font, family: 'One Too Many' });
  await inside.waitForFunction(() => document.fonts.size > 0, undefined, WAIT);
  // Read after all of them, and with the look still following.
  await say({ kind: 'raven.theme', theme: { ...LOOK, surface0: 'rgb(1, 2, 3)' } });
  await until(inside, 'rgb(1, 2, 3)');
  assert.deepEqual(await inside.evaluate(() => [...document.fonts].map((f) => [f.family.replaceAll('"', ''), f.weight, f.status])), [['Host Sans', '200 800', 'loaded']]);
  await p.close();
});
