// The review page as a build has it, in Pi's Raven pane (frame.ts is the stand-in), on a real `raven host`.
// The frame's policy is the plugin's own with regolith-csp.patch applied; without it the page has to say so.
//   RAVEN_BIN=… bun test ./agent/pane.ts
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test';
import { join } from 'node:path';
import { closeBrowser, leave, noChrome, type Pane, pane, PATCHED, press, row, UNPATCHED, write } from './frame.ts';
import { clean, type Json, world } from './world.ts';

setDefaultTimeout(60_000);
afterAll(async () => { await closeBrowser(); await clean(); });
const shots = process.env.RAVEN_TEST_SHOTS;
const shot = async (p: Pane, name: string) => { if (shots) { await p.page.waitForTimeout(250); await p.page.screenshot({ path: join(shots, `${name}.png`) }); } };

async function until(done: () => boolean) {
  for (let i = 0; !done(); i++) {
    if (i > 200) throw new Error('it never came to that');
    await Bun.sleep(50);
  }
}
const comments = async (p: Pane): Promise<boolean[]> => (await p.host.open('looker')).review.comments.map((c: Json) => c.sent);

test.skipIf(noChrome)('commented on, thought better of, sent, and asked about', async () => {
  const w = world();
  const p = await pane(w);
  await row(p.frame, 'return "hello "').waitFor();
  expect(p.errors).toEqual([]);
  await write(p.page, p.frame, 'return "hello "', 'Why a variable?');

  await p.page.keyboard.press('s');
  p.person.agrees = false;
  await press(p.page, p.frame, 'Send comments');
  await until(() => p.questions.length === 1);
  expect(await comments(p)).toEqual([false]);
  p.person.agrees = true;
  await press(p.page, p.frame, 'Send comments');
  await p.frame.waitForFunction(() => { const all = [...document.querySelectorAll('.card.comment')]; return all.length > 0 && all.every((c) => !c.textContent!.includes('Not sent')); });
  expect(await comments(p)).toEqual([true]);
  expect(p.sent).toHaveLength(1);
  expect(p.sent[0]).toContain('Why a variable?');
  await shot(p, 'pi-sent');

  // The person sees what is sent in the program's own words, once: the page shows no text of its own first.
  expect(p.questions.map((q) => q.decision)).toEqual(['commented', 'commented']);
  await leave(p.page, p.frame);
  await write(p.page, p.frame, 'name := "you"', 'Who is you?', 'a');
  await p.page.keyboard.press('s');
  await press(p.page, p.frame, 'Send questions');
  await until(() => p.sent.length === 2);
  await leave(p.page, p.frame);
  const id = /(q\d+)\. /.exec(p.sent[1]!)![1]!;
  await p.host.ask('reply', { replies: [{ id, body: 'Nobody in **particular**.' }] });
  await p.frame.locator('.card.question strong, .card.question b', { hasText: 'particular' }).waitFor();
  await shot(p, 'pi-reply');
  expect([...new Set(p.asked)].filter((m) => !/^(open|prepare|rpc raven\.(command|events)|rpc review\.setBase)$/.test(m))).toEqual([]);
  expect(p.errors).toEqual([]);
});

test.skipIf(noChrome)('an agent explains while the page is open', async () => {
  const p = await pane(world());
  await row(p.frame, 'return "hello "').waitFor();
  await p.host.ask('inquiry', { title: 'How does Hi greet?', summary: 'It adds a **name**.\n\n```mermaid\nflowchart LR\n  Hi --> name\n```', numbered: true, stops: [{ path: 'greet.go', line: 5, endLine: 6, body: 'The `name` it adds.' }] });
  await p.frame.getByRole('button', { name: /How does Hi greet\?/ }).first().waitFor();
  await p.frame.getByText('The name it adds.').first().waitFor();
  await press(p.page, p.frame, /How does Hi greet\?/);
  await p.frame.locator('strong', { hasText: 'name' }).first().waitFor();
  await p.frame.locator('svg').first().waitFor();
  await shot(p, 'pi-inquiry');
  expect(p.errors).toEqual([]);
});

const LOOK = {
  dark: false, surface0: 'rgb(250, 240, 230)', surface1: 'rgb(255, 255, 255)', surface2: 'rgb(238, 238, 238)', border: 'rgb(204, 204, 204)', foreground: 'rgb(34, 34, 34)', foregroundMuted: 'rgb(102, 102, 102)',
  accent: 'rgb(0, 102, 204)', accentForeground: 'rgb(255, 255, 255)', statusSuccess: 'green', statusWarning: 'orange', statusDanger: 'red',
  fontUi: '"Host Sans", Georgia, serif', fontMono: 'monospace', uiFontSize: 16, smallFontSize: 14, codeFontSize: 14, codeLineHeight: 22,
};

test.skipIf(noChrome)('it looks like the program around it, and changes with it under a comment being written', async () => {
  const p = await pane(world(), { theme: LOOK });
  await row(p.frame, 'return "hello "').locator('.t').click();
  const painted = () => p.frame.evaluate(() => {
    const line = getComputedStyle(document.querySelector('.row .t')!);
    return { page: getComputedStyle(document.body).backgroundColor, code: line.fontSize, height: line.lineHeight };
  });
  expect(await painted()).toEqual({ page: LOOK.surface0, code: '14px', height: '22px' });
  await p.page.keyboard.press('c');
  await p.frame.locator('textarea').fill('half a though');
  await p.say({ kind: 'raven.theme', theme: { ...LOOK, dark: true, surface0: 'rgb(10, 20, 30)', codeFontSize: 18, codeLineHeight: 28 } });
  await p.frame.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(10, 20, 30)');
  expect(await painted()).toEqual({ page: 'rgb(10, 20, 30)', code: '18px', height: '28px' });
  await p.page.keyboard.type('t');
  expect(await p.frame.locator('textarea').inputValue()).toBe('half a thought');
  // One that is wrong in one value changes nothing.
  await p.say({ kind: 'raven.theme', theme: { ...LOOK, accent: 'url(https://a.test/x)' } });
  await Bun.sleep(300);
  expect((await painted()).page).toBe('rgb(10, 20, 30)');
  expect(p.errors).toEqual([]);
});

test.skipIf(noChrome)('in a narrow pane everything is in reach', async () => {
  const p = await pane(world(), { theme: LOOK, width: 370 });
  await row(p.frame, 'return "hello "').waitFor();
  const wide = await p.frame.evaluate(() => [...document.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left < innerWidth && r.right > innerWidth + 1; }).map((b) => b.textContent));
  expect(wide).toEqual([]);
  await shot(p, 'pi-narrow');
});

test.skipIf(noChrome)('the policy: with the patch the page runs and reaches nothing, without it it says why', async () => {
  const p = await pane(world(), { script: PATCHED });
  await row(p.frame, 'return "hello "').waitFor();
  expect(await p.frame.evaluate(async () => {
    const tried = async (what: () => unknown) => { try { await what(); return 'done'; } catch { return 'refused'; } };
    return {
      origin: self.origin, parent: await tried(() => parent.document.body), fetch: await tried(() => fetch('http://pi.test/frame')),
      // In a task of its own: what the debugger calls by itself is let through.
      // oxlint-disable-next-line no-eval -- the policy has to refuse it
      eval: await tried(() => new Promise((done, failed) => { setTimeout(() => { try { done((0, eval)('1')); } catch (e) { failed(e as Error); } }); })), storage: await tried(() => localStorage.length),
    };
  })).toMatchObject({ origin: 'null', parent: 'refused', fetch: 'refused', eval: 'refused', storage: 'refused' });

  const old = await pane(world(), { script: UNPATCHED });
  await old.frame.getByText('WebAssembly').waitFor();
  expect(await old.frame.locator('#error').textContent()).toContain('Update its Raven plugin');
});
