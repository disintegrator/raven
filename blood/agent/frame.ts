// A stand-in for Pi Roam's Raven pane, in a real Chrome: the plugin's way with Raven's page, on a real
// `raven host`. The page is served with the headers the plugin gives it, in the sandbox it puts it in, and
// gets a port of three methods. An answer is put in the "conversation" only when the "person" agrees, and
// trust is asked of them too. Nothing here is Pi's own code, and nothing leaves this process.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, chromium, type Frame, type Page } from 'playwright-core';
import { type Json, PiHost, type World } from './world.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
export const noChrome = !existsSync(CHROME);
let browser: Browser | undefined;
export async function chrome(): Promise<Browser> {
  return (browser ??= await chromium.launch({ executablePath: CHROME, headless: true, args: ['--enable-unsafe-swiftshader'] }));
}
export async function closeBrowser(): Promise<void> { await browser?.close(); }

/** What the plugin allows scripts, as the patch beside this has it before and after. */
const patch = readFileSync(join(import.meta.dir, 'regolith-csp.patch'), 'utf8');
const scripts = (sign: string) => {
  const found = new RegExp(`^\\${sign}\\t"(script-src [^"]+)",$`, 'm').exec(patch);
  if (!found) throw new Error('the patch says nothing of scripts');
  return found[1]!;
};
export const PATCHED = scripts('+');
export const UNPATCHED = scripts('-');
const policy = (script: string) => ["default-src 'none'", script, "style-src 'unsafe-inline'", 'img-src data:', 'font-src data:', "base-uri 'none'", "form-action 'none'", 'sandbox allow-scripts allow-forms', "frame-ancestors 'self'"].join('; ');

/** A control, pressed with the mouse where it is drawn. */
export async function press(page: Page, frame: Frame, name: RegExp | string): Promise<void> {
  const box = (await frame.getByRole('button', { name }).first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
export const row = (frame: Frame, text: string) => frame.locator('.row', { hasText: text }).first();
/** Closes the sheet over the code, which an answer that just came may have opened again. */
export async function leave(page: Page, frame: Frame): Promise<void> {
  for (let i = 0; await frame.evaluate(() => document.querySelector('.row')?.closest('[inert]') !== null); i++) {
    if (i > 20) throw new Error('the sheet stays');
    await page.keyboard.press('Escape');
    await Bun.sleep(100);
  }
}
/** Writes under a line, by its key: `c` a comment, `a` a question. */
export async function write(page: Page, frame: Frame, on: string, body: string, key = 'c'): Promise<void> {
  await row(frame, on).locator('.t').click();
  await page.keyboard.press(key);
  await frame.locator('textarea').fill(body);
  await page.keyboard.press('Control+Enter');
  await frame.locator('.card', { hasText: body }).first().waitFor();
}

export interface Pane {
  page: Page;
  frame: Frame;
  host: PiHost;
  /** What was put in the conversation, as the person. */
  sent: string[];
  /** The questions put to the person. */
  questions: Json[];
  /** The methods the frame asked for. */
  asked: string[];
  person: { agrees: boolean };
  errors: string[];
  /** Says something on the port that answers nothing. `base64` arrives as `bytes`. */
  say(message: object): Promise<void>;
  /** The change the plugin takes the page to show. */
  shown(): string | undefined;
}

export async function pane(w: World, { theme, script = PATCHED, html, colorScheme = 'dark' as 'dark' | 'light', width = 1200 }: { theme?: unknown; script?: string; html?: string; colorScheme?: 'dark' | 'light'; width?: number } = {}): Promise<Pane> {
  const host = new PiHost(w);
  const body = html ?? (await host.ask('frame')).html;
  const page = await (await chrome()).newPage({ viewport: { width, height: 800 }, colorScheme });
  page.setDefaultTimeout(15_000);
  const p: Pane = {
    page, host, sent: [], questions: [], asked: [], person: { agrees: true }, errors: [], frame: page.mainFrame(), shown: () => shown,
    say: (message) => page.evaluate((said) => {
      const { base64, ...rest } = said as { base64?: string };
      (window as unknown as { port: MessagePort }).port.postMessage(base64 === undefined ? rest : { ...rest, bytes: Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer });
    }, message),
  };
  let shown: string | undefined;
  page.on('pageerror', (e) => p.errors.push(e.message));
  await page.exposeFunction('toPlugin', async (method: string, input: Json) => {
    p.asked.push(method === 'rpc' ? `rpc ${input?.method}` : method);
    try {
      if (!['open', 'rpc', 'prepare'].includes(method)) return { error: 'Raven asked for something Pi doesn’t offer it.' };
      if (JSON.stringify(input).length > 512 * 1024) return { error: 'This is too much to send at once.' };
      if (method === 'rpc' && input.method === 'lsp.trust') {
        p.questions.push(input);
        return p.person.agrees ? { result: await host.ask(method, input) } : { error: 'Not allowed.' };
      }
      if (method !== 'prepare') {
        const result = await host.ask(method, input);
        if ((method === 'open' && input.scope !== 'committed') || input.method === 'review.setBase') shown = result.key ?? shown;
        return { result };
      }
      const { ticket, text } = await host.ask('prepare', input);
      p.questions.push({ decision: input.decision, text });
      if (!p.person.agrees) return { error: 'Not sent.' };
      // As the plugin does: asked again right before sending, it has to be what the person saw.
      const now = await host.ask('prepare', input);
      if (now.ticket !== ticket || now.text !== text) return { error: 'The review changed meanwhile.' };
      p.sent.push(text);
      return { result: await host.ask('ack', { ticket }) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });
  await page.route('http://pi.test/**', (route) => new URL(route.request().url()).pathname === '/frame'
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': policy(script), 'x-frame-options': 'SAMEORIGIN' }, body })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><body></body>' }));
  await page.goto('http://pi.test/');
  await page.evaluate((look) => {
    const el = document.createElement('iframe');
    el.setAttribute('sandbox', 'allow-scripts allow-forms');
    let connected = false;
    addEventListener('message', (event) => {
      if (connected || event.source !== el.contentWindow || event.origin !== 'null' || event.data?.kind !== 'raven.ready' || event.data.version !== 1) return;
      connected = true;
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = async ({ data }) => {
        port1.postMessage({ id: data.id, ...(await (window as unknown as { toPlugin(m: string, i: unknown): Promise<object> }).toPlugin(data.method, data.input ?? {})) });
      };
      (window as unknown as { port: MessagePort }).port = port1;
      el.contentWindow!.postMessage({ kind: 'raven.connect', version: 1, ...(look === null ? {} : { theme: look }) }, '*', [port2]);
    });
    el.src = '/frame';
    document.body.append(el);
  }, (theme ?? null) as Json);
  await page.waitForFunction(() => frames.length === 1);
  p.frame = page.frames().find((f) => f.url().endsWith('/frame')) ?? (await page.waitForEvent('framenavigated', (f) => f.url().endsWith('/frame')));
  return p;
}
