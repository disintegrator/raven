// A shared file: the page with a review in it, and no program around it. The host that answers is Blood's
// (app/offline.blood). Here is only what a browser alone can do: read the page's own text, keep a reader's
// words between visits, and hand over a file. Nothing is loaded and nothing is called.
export const name = 'offline';

// Never whole in this script: a file has to have the one marker, in its head.
const COMMENT = 'raven:data';
const MARKER = ['<!', COMMENT, '>'].join('--');
const START = '{"format":"raven.share"';
const READER = 'raven.reader';
const element = () => document.getElementById('raven-data');
export const here = () => element()?.textContent.startsWith(START) ?? false;

let source = '';
let data = '';
let unkept = false;

/**
 * Before anything changes the document: its text as it was made, with room for a review where one was. Also
 * takes the review out of the document, which would hold it twice.
 */
export function keepSource() {
  const e = element();
  const text = e?.textContent ?? '';
  const place = document.createComment(COMMENT);
  e?.replaceWith(place);
  // A server's page has a nonce on its script, which is only good there.
  const page = document.documentElement.cloneNode(true);
  for (const one of page.querySelectorAll('[nonce]')) one.removeAttribute('nonce');
  source = `<!doctype html>\n${page.outerHTML}\n`;
  if (!e) return;
  if (text.startsWith(START)) data = text;
  place.replaceWith(holding(data ? START : text));
}

/** The element that Blood looks for (contract/share.blood), attribute by attribute. */
function holding(text) {
  const e = document.createElement('script');
  e.type = 'application/json';
  e.setAttribute('id', 'raven-data');
  e.textContent = text;
  return e;
}

/** Hands the browser this page with `json` in it, to save. */
export function saveShared(file, json) {
  if (!source.includes(MARKER)) throw new Error('This page has no room for a review. Run "raven share" instead.');
  const html = source.replace(MARKER, () => holding(json.replace(/</g, '\\u003c')).outerHTML);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  unkept = false;
}

/** A browser may keep nothing for a local file, or for a frame without an origin. */
const kept = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

export async function connect(page) {
  const { exports: e } = await page.wasm();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  /** Calls an export with text as its last argument. */
  const give = (what, text, ...first) => {
    const bytes = encoder.encode(text);
    const size = Math.max(bytes.length, 1);
    const at = e.blood_alloc(size, 16) >>> 0;
    if (!at) throw new Error('This review is too large for this browser.');
    new Uint8Array(e.memory.buffer, at, bytes.length).set(bytes);
    try { return e[what](...first, at, bytes.length); } finally { e.blood_free(at, size); }
  };
  const copied = (size) => {
    if (!size) return '';
    const at = e.blood_alloc(size, 16) >>> 0;
    if (!at) throw new Error('This review is too large for this browser.');
    const got = e.raven_offline_copy(host, at, size) >>> 0;
    const text = decoder.decode(new Uint8Array(e.memory.buffer, at, got));
    e.blood_free(at, size);
    return text;
  };

  const host = give('raven_offline_open', data);
  data = '';
  // The file's own name comes first: what is kept for it is asked for by that.
  const seed = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const why = copied(give('raven_offline_begin', JSON.stringify({ seed, reader: kept(READER), kept: null }), host) >>> 0);
  if (why) throw new Error(why);
  const take = (what) => copied(e.raven_offline_take(host, what) >>> 0);
  const slot = take(3);
  let last = kept(slot);
  if (last) give('raven_offline_bring', last, host);
  take(1);

  const keep = (text) => {
    try {
      const now = localStorage.getItem(slot);
      if (now && now !== last) {
        // Another page of this file wrote since.
        give('raven_offline_bring', now, host);
        text = take(1) || text;
      }
      localStorage.setItem(slot, text);
      last = text;
      unkept = false;
    } catch {
      unkept = take(4) === '1';
    }
  };
  const answer = () => {
    const text = take(1);
    if (text) keep(text);
    const reader = take(2);
    if (reader) try { localStorage.setItem(READER, reader); } catch { /* It lasts as long as the page. */ }
    for (let line; (line = take(0)); ) page.line(line);
  };
  addEventListener('beforeunload', (event) => { if (unkept) event.preventDefault(); });
  return {
    settings: { title: take(5), downloads: true, modals: true },
    send(line) {
      give('raven_offline_line', line, host, BigInt(Date.now()));
      // An answer never comes before `send` is over, as with any other host.
      queueMicrotask(answer);
    },
  };
}
