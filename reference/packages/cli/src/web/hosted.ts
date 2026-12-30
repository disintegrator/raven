// The review app in a frame of another program's page (raven host). The frame has no origin of its own
// and may call nothing: everything goes through one MessagePort, which the page around it hands over
// when this one says it is ready. What the port takes is what a ReviewClient asks, and no more.
//
// The reviewer's answer goes straight to the conversation the review is shown beside. The page around
// this one shows them what will be sent and asks first, so an answer that comes back has been sent, and
// one they thought better of comes back as an error, with everything here left as it was.
//
// The page around this one may also say how it looks, with the port and again whenever that changes, and
// give the fonts it uses. That is for this page alone: none of it goes on to raven.
import type { Answered, AnswerState, HostTheme, ReviewClient } from '@raven/ui';
import { fontTaker, themeFrom } from './appearance.ts';

const VERSION = 1;
/** What the page around this one says when it hands the port over. */
interface Connect {
  kind: 'raven.connect';
  version: typeof VERSION;
  /** The page can save a file from its frame: Share is offered. */
  share?: boolean;
  /** How that page looks. Read by themeFrom. */
  theme?: unknown;
}
type Reply = { id: number; result: unknown } | { id: number; error: string };
/** What the port brings: answers, and what the page around this one says unasked. */
type Said = Reply | { id?: undefined; kind: 'raven.theme'; theme: unknown } | { id?: undefined; kind: 'raven.font' };

const isConnect = (data: unknown): data is Connect =>
  typeof data === 'object' && data !== null && (data as Connect).kind === 'raven.connect' && (data as Connect).version === VERSION;

/** Says this page is ready and waits for the port: once, and only from the page this one is framed by. */
function connected(): Promise<{ port: MessagePort; about: Connect }> {
  return new Promise((resolve) => {
    const hear = (event: MessageEvent) => {
      const port = event.ports[0];
      if (window.parent === window || event.source !== window.parent || !isConnect(event.data) || !port) return;
      window.removeEventListener('message', hear);
      resolve({ port, about: event.data });
    };
    window.addEventListener('message', hear);
    window.parent.postMessage({ kind: 'raven.ready', version: VERSION }, '*');
  });
}

/** The review as the page around this one hands it over. `onTheme` hears each theme that page gives, the first before this resolves. */
export async function hostedClient(onTheme: (theme: HostTheme) => void): Promise<ReviewClient> {
  const { port, about } = await connected();
  const show = (given: unknown) => {
    const theme = themeFrom(given);
    if (theme) onTheme(theme);
  };
  show(about.theme);
  const takeFont = fontTaker(document);
  const waiting = new Map<number, { resolve(value: unknown): void; reject(err: Error): void }>();
  let last = 0;
  port.onmessage = ({ data }: MessageEvent<Said>) => {
    if (typeof data !== 'object' || data === null) return;
    if (data.id === undefined) {
      if (data.kind === 'raven.theme') show(data.theme);
      else if (data.kind === 'raven.font') takeFont(data);
      return;
    }
    const one = waiting.get(data.id);
    if (!one) return;
    waiting.delete(data.id);
    if ('error' in data) one.reject(new Error(data.error));
    else one.resolve(data.result);
  };
  const ask = <T>(method: 'open' | 'rpc' | 'share' | 'prepare', input: unknown) => new Promise<T>((resolve, reject) => {
    const id = ++last;
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
    port.postMessage({ id, method, input });
  });
  const state: AnswerState = { waiting: false, who: 'This conversation', direct: true, followups: true };
  return {
    // Raven knows which folder this is, and goes by nothing a page says of it.
    dir: '',
    call: (method, input) => ask('rpc', { method, input }),
    openChange: (scope) => ask('open', { scope }),
    agents: async () => [],
    send: async () => {
      throw new Error('This review is answered to the conversation it is shown in.');
    },
    ...(about.share ? { share: (changeSetId: string) => ask<{ name: string; html: string }>('share', { changeSetId }) } : {}),
    answers: {
      state: async () => state,
      send: (changeSetId) => ask<Answered & { sent: number }>('prepare', { decision: 'commented', changeSetId }),
      approve: (changeSetId) => ask<Answered>('prepare', { decision: 'approved', changeSetId }),
      // Nothing is ever kept for later: there is nothing to take back.
      takeBack: async () => {},
      ask: (changeSetId, ids) => ask<{ asked: number; delivered: boolean }>('prepare', { decision: 'asked', changeSetId, ...(ids ? { ids } : {}) }),
    },
  };
}
