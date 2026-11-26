// Browser entry for `raven review` and `raven serve`: a ReviewClient over fetch.
import { DARK_THEME, LIGHT_THEME, type ReviewClient } from '@raven/ui';
import { mountReview } from '@raven/ui/dom';

interface PageConfig {
  dir: string;
  /** The key of this run. The server answers only calls that carry it. */
  token: string;
  /** Who is waiting for this review's answer, when somebody is. */
  waiting: { who: string } | null;
}
const config = (window as unknown as { __REVIEW__: PageConfig }).__REVIEW__;

/** Set once the review is answered: the server then goes away, and that is not a fault to report. */
let answered = false;

/** Shown when the server cannot be reached: its command has ended, or the connection has dropped. */
function unreachable() {
  if (answered || document.getElementById('raven-gone')) return;
  const box = document.createElement('div');
  box.id = 'raven-gone';
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;inset:auto 16px 16px 16px;z-index:1000;max-width:60ch;margin:0 auto;padding:12px 14px;border-radius:8px;background:#2b2118;color:#f3e8dc;font:14px/1.5 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)';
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
    res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': config.token }, body: JSON.stringify(input) });
  } catch {
    unreachable();
    throw new Unreachable('The review cannot be reached.');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json as T;
}

const client: ReviewClient = {
  dir: config.dir,
  call: (method, input) => post(`/api/rpc/${method}`, input),
  openChange: (scope) => post('/api/open', { scope }),
  // The one who can be answered is whoever is waiting. With nobody waiting, comments are copied.
  agents: async () => (config.waiting ? [{ id: 'caller', title: config.waiting.who, status: 'waiting' }] : []),
  send: async (changeSetId) => {
    if (!config.waiting) throw new Error('Nobody is waiting on this review. Copy the comments as Markdown instead.');
    const { sent } = await post<{ sent: number }>('/api/send', { changeSetId });
    answered = true;
    return sent;
  },
  ...(config.waiting
    ? {
        waiting: config.waiting,
        approve: async (changeSetId: string) => {
          await post('/api/approve', { changeSetId });
          answered = true;
        },
      }
    : {}),
};

// The theme follows the system, live, unless the link names one (?theme=light or dark).
const named = new URLSearchParams(location.search).get('theme');
const prefersLight = matchMedia('(prefers-color-scheme: light)');
const theme = () => ((named ? named === 'light' : prefersLight.matches) ? LIGHT_THEME : DARK_THEME);
const paint = () => {
  document.documentElement.style.background = document.body.style.background = theme().surface0;
};
paint();
const app = mountReview(document.getElementById('app')!, client, theme());
if (!named) {
  prefersLight.addEventListener('change', () => {
    paint();
    app.setTheme(theme());
  });
}
