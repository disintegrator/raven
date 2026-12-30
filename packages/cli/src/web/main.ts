// Browser entry for `raven review` and `raven serve`: a ReviewClient over fetch, and the review app
// mounted with it. The app keeps its place in the page's address, where the page's key and its
// theme are, and stay. In a frame of another program's page (raven host) the client is hosted.ts's, and
// the app keeps its place in memory: the frame has no address of its own.
import { mountReview, type ReviewApp } from '@raven/ui/app';
import { DARK_THEME, LIGHT_THEME, type Answered, type AnswerState, type HostTheme, type ReviewClient } from '@raven/ui';
import { hostedClient } from './hosted.ts';

export interface PageConfig {
  dir: string;
  /** The key of this run. The server answers only calls that carry it. */
  token: string;
  /** The path this review is served under: "" when it is the only one, "/r/<id>" among several. */
  base: string;
  /** Set when a command can ask for this review's answer: who that is, to start a sentence. */
  answers: { who: string } | null;
}
const given = (window as unknown as { __REVIEW__: PageConfig | { hosted: true } }).__REVIEW__;
const hosted = 'hosted' in given;
/** Only a page of raven's own server calls it. */
const config = given as PageConfig;

/** Set once the review is answered: the server then goes away, and that is not a fault to report. */
let answered = false;

/** Shown when the server cannot be reached: its command has ended, or the connection has dropped. */
function unreachable() {
  if (answered || document.getElementById('raven-gone')) return;
  const box = document.createElement('div');
  box.id = 'raven-gone';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;inset:auto 16px 16px 16px;z-index:1000;max-width:60ch;margin:0 auto;padding:12px 14px;background:#2b2118;color:#f3e8dc;font:14px/1.5 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)';
  const text = document.createElement('p');
  text.style.margin = '0 0 8px';
  text.textContent = 'This review cannot be reached. If its command has ended, run it again for a new link: your marks and your comments are kept.';
  const again = document.createElement('button');
  again.textContent = 'Try again';
  again.style.cssText = 'font:inherit;padding:4px 10px;border-radius:6px;border:1px solid #6b5a48;background:transparent;color:inherit;cursor:pointer';
  again.onclick = () => location.reload();
  box.append(text, again);
  document.body.append(box);
}

/** A call that could not be made at all. The page has said so (unreachable), so it is not also an error to report. */
class Unreachable extends Error {}
window.addEventListener('unhandledrejection', (event) => {
  if (event.reason instanceof Unreachable) event.preventDefault();
});

async function post<T>(path: string, input: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': config.token }, body: JSON.stringify(input) });
  } catch {
    unreachable();
    throw new Unreachable('The review cannot be reached.');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json as T;
}

/** The review's host goes away with an answer that closes it: after that, not reaching it is not a fault. */
const closing = <T extends Answered>(result: T): T => {
  if (result.closed) answered = true;
  return result;
};

const served = (): ReviewClient => ({
  dir: config.dir,
  call: (method, input) => post(`/api/rpc/${method}`, input),
  openChange: (scope) => post('/api/open', { scope }),
  // This host has no agents of its own to pick from: an answer goes to the command that asks for it.
  agents: async () => [],
  send: async () => {
    throw new Error('Nobody is waiting on this review. Copy the comments as Markdown instead.');
  },
  share: (changeSetId) => post<{ name: string; html: string }>('/api/share', { changeSetId }),
  ...(config.answers
    ? {
        answers: {
          state: () => post<AnswerState>('/api/answers', {}),
          send: async (changeSetId: string) => closing(await post<Answered & { sent: number }>('/api/send', { changeSetId })),
          approve: async (changeSetId: string) => closing(await post<Answered>('/api/approve', { changeSetId })),
          takeBack: async () => void (await post('/api/take-back', {})),
          ask: (changeSetId: string, ids?: string[]) => post<{ asked: number; delivered: boolean }>('/api/ask', { changeSetId, ...(ids ? { ids } : {}) }),
        },
      }
    : {}),
});

// The theme is the host's, when this page is in a frame and its host gave one; else the one the link
// names (?theme=light or dark); else the system's. It is followed live.
const named = new URLSearchParams(location.search).get('theme');
const prefersLight = matchMedia('(prefers-color-scheme: light)');
let host: HostTheme | undefined;
let app: ReviewApp | undefined;
const theme = () => host ?? ((named ? named === 'light' : prefersLight.matches) ? LIGHT_THEME : DARK_THEME);
const show = () => {
  const now = theme();
  if (hosted) document.documentElement.style.colorScheme = now.dark ? 'dark' : 'light';
  document.documentElement.style.background = document.body.style.background = now.surface0;
  app?.setTheme(now);
};
show();
prefersLight.addEventListener('change', show);
const mount = (client: ReviewClient) => {
  app = mountReview(document.getElementById('app')!, client, theme(), hosted ? { place: 'memory' } : { place: 'address', base: config.base, keep: ['t', 'theme'] });
};
if (hosted) {
  void hostedClient((given) => {
    host = given;
    show();
  }).then(mount);
} else mount(served());
