// Browser entry for `paseo-review serve`: a ReviewClient over fetch.
import { DARK_THEME, LIGHT_THEME, type ReviewClient } from '@paseo-review/ui';
import { mountReview } from '@paseo-review/ui/dom';

const config = (window as unknown as { __REVIEW__: { dir: string } }).__REVIEW__;

async function post<T>(path: string, input: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? res.statusText);
  return json as T;
}

const client: ReviewClient = {
  dir: config.dir,
  call: (method, input) => post(`/api/rpc/${method}`, input),
  openChange: (scope) => post('/api/open', { scope }),
  agents: async () => [],
  send: async () => {
    throw new Error('The standalone page has no agents to send to. Copy the comments as Markdown instead.');
  },
};

const light = new URLSearchParams(location.search).get('theme') === 'light';
mountReview(document.getElementById('app')!, client, light ? LIGHT_THEME : DARK_THEME);
