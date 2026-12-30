// The script inside a shared review's file: the review app, with a host that answers from the
// snapshot the file holds. It runs from disk, loads nothing and calls nothing. A file's address is
// its path on somebody's disk, so the app keeps its place in the address's fragment.
import type { Snapshot } from '@raven/protocol';
import { SNAPSHOT_ELEMENT, snapshotHtml } from '@raven/protocol/page';
import { DARK_THEME, LIGHT_THEME, snapshotClient, type Keep } from '@raven/ui';
import { mountReview } from '@raven/ui/app';

// This script's own text: a copy saved from the page is drawn by the same script. Read while the
// script first runs, which is the only time the page says which script is running.
const self = document.currentScript?.textContent ?? '';
const snapshot = JSON.parse(document.getElementById(SNAPSHOT_ELEMENT)!.textContent ?? 'null') as Snapshot;

// A reader's comments are kept in the browser's storage, where it has one for this page.
const remembered = new Map<string, string>();
const keep: Keep = {
  get: (key) => {
    try {
      return localStorage.getItem(key) ?? remembered.get(key) ?? null;
    } catch {
      return remembered.get(key) ?? null;
    }
  },
  set: (key, value) => {
    remembered.set(key, value);
    try {
      localStorage.setItem(key, value);
    } catch {
      // No storage here: what the reader does lasts as long as the page.
    }
  },
};

const client = snapshotClient(snapshot, keep, { html: (copy) => snapshotHtml(copy, self) });

const prefersLight = matchMedia('(prefers-color-scheme: light)');
const theme = () => (prefersLight.matches ? LIGHT_THEME : DARK_THEME);
const paint = () => {
  document.documentElement.style.background = document.body.style.background = theme().surface0;
};
paint();
const app = mountReview(document.getElementById('app')!, client, theme(), { place: 'fragment' });
prefersLight.addEventListener('change', () => {
  paint();
  app.setTheme(theme());
});
