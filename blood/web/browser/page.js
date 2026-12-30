// The browser's part of the page. Blood decides everything; here text becomes elements, never markup,
// and what the person does with them becomes messages Blood wrote or knows (`Msg` in app/model.blood).
import { start } from '../dist/js/host.js';

const PANE = 1; // view.blood
const pane = document.getElementById('pane');
const root = document.documentElement;
const light = matchMedia('(prefers-color-scheme: light)');
const narrow = matchMedia('(max-width: 819px)');
const el = (tag, className = '', text = '') => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
};
const fail = (error) => {
  const e = document.getElementById('error');
  e.hidden = false;
  e.textContent = error?.message ?? String(error);
};

let ui;
let draw = () => {};
let port;
let pending = false;

/** One frame for however many messages come at once. */
function soon() {
  if (pending) return;
  pending = true;
  queueMicrotask(() => { pending = false; draw(); });
}
function tell(message) {
  if (!ui || ui.dead) return;
  ui.call('raven_do', JSON.stringify(message));
  soon();
}

// The document pane

const elements = new Map(); // a block's id to { block (as JSON), el }
const drawn = { key: '', reveal: 0, from: -1, to: -1, unsaved: false };
const scrolls = new Map();
let rowOf = new Map(); // a row's number to its element

function button(action) {
  const b = el('button', action.main ? 'act main' : 'act', action.label);
  b.type = 'button';
  b.disabled = action.off;
  b.onclick = () => tell(action.message);
  return b;
}
const actions = (list, className = 'acts') => {
  const e = el('div', className);
  e.append(...list.map(button));
  return e;
};
const when = (ms) => {
  const t = el('time', '', new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
  t.dateTime = new Date(ms).toISOString();
  return t;
};
const card = (label, tag) => {
  const e = el('article', 'card');
  const head = el('header');
  head.append(el('strong', '', label));
  if (tag) head.append(el('span', 'tag', tag));
  e.append(head);
  return e;
};

const make = {
  code(b) {
    const e = el('div', 'code');
    e.style.containIntrinsicHeight = `auto ${b.rows.length * 20}px`;
    b.rows.forEach((r, i) => {
      const row = el('div', `row ${r.kind}`);
      row.dataset.row = b.first + i;
      row.append(el('span', 'n', r.base ?? ''), el('span', 'n', r.head ?? ''), el('span', 'sign', { add: '+', delete: '−' }[r.kind] ?? ''), el('span', 't', r.text));
      e.append(row);
    });
    return e;
  },
  gap: (b) => el('div', 'gap', b.text || '…'),
  unit(b) {
    const e = el('div', 'unit');
    e.append(el('h2', '', b.name), el('span', 'plus', `+${b.additions}`), el('span', 'minus', `−${b.deletions}`));
    if (b.seen === 'changed') e.append(el('span', 'tag warn', 'changed since you viewed it'));
    const mark = button(b.action);
    mark.ariaPressed = String(b.seen === 'viewed');
    e.append(mark);
    return e;
  },
  thread(b) {
    const e = card(b.label, b.tag);
    e.classList.add(b.question ? 'question' : 'comment');
    e.firstChild.append(when(b.at_ms));
    if (b.quote) e.append(el('pre', 'quote', b.quote));
    e.append(el('p', 'body', b.body));
    for (const r of b.replies) {
      const reply = el('div', 'reply');
      reply.append(el('b', '', 'The agent'), el('p', 'body', r.body));
      e.append(reply);
    }
    if (b.actions.length) e.append(actions(b.actions));
    return e;
  },
  draft(b) {
    const e = card(b.label);
    e.classList.add('draft');
    const quote = el('pre', 'quote');
    e.append(quote);
    const box = el('textarea');
    box.value = b.text;
    box.placeholder = b.hint;
    box.ariaLabel = b.label;
    box.oninput = () => tell({ type: 'typed', draft: b.draft, text: box.value });
    box.onkeydown = (k) => {
      if (k.isComposing) return;
      if (k.key === 'Enter' && (k.ctrlKey || k.metaKey)) { k.preventDefault(); e.save.click(); }
      if (k.key === 'Escape') { k.stopPropagation(); pane.focus({ preventScroll: true }); }
    };
    e.append(box);
    e.update = (now) => {
      while (box.nextSibling) box.nextSibling.remove();
      e.querySelector('strong').textContent = box.ariaLabel = now.label;
      quote.textContent = now.quote;
      quote.hidden = !now.quote;
      box.readOnly = now.saving;
      if (now.fault) { const p = el('p', 'body bad', now.fault); p.setAttribute('role', 'alert'); e.append(p); }
      const row = actions([now.save, ...now.others]);
      row.append(el('span', 'tag', 'Ctrl or Cmd + Enter'));
      e.save = row.firstChild;
      e.append(row);
    };
    e.update(b);
    e.fresh = () => { e.scrollIntoView({ block: 'nearest' }); box.focus({ preventScroll: true }); box.setSelectionRange(box.value.length, box.value.length); };
    return e;
  },
  title(b) {
    const e = el('div', 'title');
    e.append(el('h1', '', b.text));
    if (b.detail) e.append(el('p', '', b.detail));
    return e;
  },
  say: (b) => el('p', b.bad ? 'say bad' : 'say', b.text),
  keys(b) {
    const e = el('dl', 'keys');
    for (const k of b.keys) e.append(el('dt', '', k.key), el('dd', '', k.does));
    return e;
  },
  text(b) {
    const e = el('div', 'text');
    const pre = el('pre', '', b.text);
    const said = el('span', 'tag');
    said.setAttribute('role', 'status');
    const row = el('div', 'acts');
    const copy = el('button', 'act main', 'Copy');
    const save = el('button', 'act', 'Save as a file');
    copy.disabled = save.disabled = b.off;
    const done = (what) => { said.textContent = what; tell({ type: 'exported' }); };
    copy.onclick = () => {
      // A frame without an origin has no clipboard of its own; the old way works on a press.
      const range = document.createRange();
      range.selectNodeContents(pre);
      const chosen = getSelection();
      chosen.removeAllRanges();
      chosen.addRange(range);
      let copied = false;
      const put = (event) => { event.clipboardData.setData('text/plain', b.text); event.preventDefault(); copied = true; };
      document.addEventListener('copy', put, { once: true });
      const ok = document.execCommand('copy');
      document.removeEventListener('copy', put);
      if (ok && copied) done('Copied');
      else said.textContent = 'This browser didn’t allow it. The text is selected: copy it with Ctrl or Cmd + C.';
    };
    // Copied by hand, whole.
    pre.addEventListener('copy', () => { if (getSelection().toString().trim() === b.text.trim()) done('Copied'); });
    save.onclick = () => {
      const a = el('a');
      a.href = URL.createObjectURL(new Blob([b.text], { type: 'text/markdown' }));
      a.download = b.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      done('Handed to the browser to save');
    };
    row.append(copy, save, said);
    e.append(pre, row);
    return e;
  },
  actions: (b) => actions(b.actions, 'acts wide'),
};

function showPane(next) {
  const other = next.key !== drawn.key;
  if (other) scrolls.set(drawn.key, pane.scrollTop);
  const kept = new Set();
  const fresh = [];
  let at = pane.firstChild;
  for (const b of next.blocks) {
    const json = JSON.stringify(b);
    kept.add(b.id);
    let have = elements.get(b.id);
    if (have && have.json !== json) {
      if (have.el.update) have.el.update(b);
      else {
        const e = make[b.type](b);
        have.el.replaceWith(e);
        if (have.el === at) at = e;
        have.el = e;
      }
      have.json = json;
    }
    if (!have) {
      have = { json, el: make[b.type](b) };
      elements.set(b.id, have);
      if (have.el.fresh) fresh.push(have.el);
    }
    if (have.el === at) at = at.nextSibling;
    else pane.insertBefore(have.el, at);
  }
  for (const [id, { el: e }] of elements) if (!kept.has(id)) { e.remove(); elements.delete(id); }
  rowOf = new Map([...pane.querySelectorAll('.row')].map((e) => [Number(e.dataset.row), e]));
  drawn.key = next.key;
  drawn.unsaved = next.unsaved;
  drawn.from = -1;
  if (other) pane.scrollTop = scrolls.get(next.key) ?? 0;
  // A box that just opened takes the keys; the ones that came back with their file don't.
  if (!other && fresh.length) fresh.at(-1).fresh();
}

function showCursor(c) {
  if (c.from !== drawn.from || c.to !== drawn.to) {
    for (const e of pane.querySelectorAll('.chosen')) e.classList.remove('chosen');
    for (let r = c.from; r <= c.to; r++) rowOf.get(r)?.classList.add('chosen');
    drawn.from = c.from;
    drawn.to = c.to;
  }
  if (c.reveal !== drawn.reveal && rowOf.has(c.at)) {
    drawn.reveal = c.reveal;
    const row = rowOf.get(c.at);
    // Twice: rows out of sight have a guessed height until they are near.
    for (let i = 0; i < 2; i++) {
      const box = row.getBoundingClientRect(), view = pane.getBoundingClientRect();
      if (box.top < view.top + 48) pane.scrollTop += box.top - view.top - 90;
      else if (box.bottom > view.bottom - 24) pane.scrollTop += box.bottom - view.bottom + Math.min(160, view.height / 3);
    }
  }
  mark(c.word ? rowOf.get(c.at) : null, c.word);
}

/** Underlays the chosen name wherever it is in its line, without touching the text. */
function mark(row, word) {
  if (!globalThis.CSS?.highlights) return;
  CSS.highlights.delete('word');
  const text = row?.lastChild.firstChild;
  if (!text) return;
  const ranges = [];
  for (const m of text.data.matchAll(NAME)) {
    if (m[0] !== word) continue;
    const r = new Range();
    r.setStart(text, m.index);
    r.setEnd(text, m.index + word.length);
    ranges.push(r);
  }
  if (ranges.length) CSS.highlights.set('word', new Highlight(...ranges));
}
const NAME = /[\p{L}_$][\p{L}\p{N}_$]*/gu;

function nameAt(event, row) {
  const at = document.caretPositionFromPoint?.(event.clientX, event.clientY) ?? null;
  const range = at ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = at?.offsetNode ?? range?.startContainer;
  const offset = at?.offset ?? range?.startOffset;
  if (!node || node !== row.lastChild.firstChild) return null;
  for (const m of node.data.matchAll(NAME)) {
    if (m.index <= offset && offset <= m.index + m[0].length) {
      return { name: m[0], column: new TextEncoder().encode(node.data.slice(0, m.index)).length };
    }
  }
  return null;
}
const rowAt = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('.row');

pane.addEventListener('click', (event) => {
  const row = rowAt(event.target);
  if (!row) return;
  const n = Number(row.dataset.row);
  const chosen = getSelection();
  if (event.shiftKey) {
    chosen.removeAllRanges();
    tell({ type: 'row', row: n, extend: true });
    return;
  }
  if (!chosen.isCollapsed) {
    const a = rowAt(chosen.anchorNode), z = rowAt(chosen.focusNode);
    if (a && z && a !== z) { tell({ type: 'rows', from: Number(a.dataset.row), to: Number(z.dataset.row) }); return; }
  }
  const name = event.target.classList.contains('t') ? nameAt(event, row) : null;
  tell(name ? { type: 'word', row: n, ...name, open: event.ctrlKey || event.metaKey } : { type: 'row', row: n, extend: false });
});
// Shift-click chooses lines; the browser would select text for it.
pane.addEventListener('mousedown', (event) => { if (event.shiftKey && rowAt(event.target)) event.preventDefault(); });

const KEYS = new Set(['j', 'k', 'n', 'p', 'v', 'V', 'f', 'o', 'r', 'c', 'a', 'u', 's', '?', 'Escape', 'ArrowDown', 'ArrowUp']);
addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (/^(INPUT|TEXTAREA)$/.test(event.target.tagName) || !KEYS.has(event.key)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat && !/^[jknp]$|^Arrow/.test(event.key)) return;
  tell({ type: 'key', key: event.shiftKey && event.key.startsWith('Arrow') ? `Shift+${event.key}` : event.key });
}, { capture: true });
addEventListener('beforeunload', (event) => { if (drawn.unsaved) event.preventDefault(); });

// Blood's frame

/** How wide each character is in each of Blood's faces, as a part of the font's size (`ui.web.Measured`). */
function widths() {
  const ink = document.createElement('canvas').getContext('2d');
  const mono = 'ui-monospace,SFMono-Regular,Menlo,monospace';
  const faces = ['400 100px system-ui,sans-serif', '500 100px system-ui,sans-serif', '600 100px system-ui,sans-serif', '700 100px system-ui,sans-serif', `400 100px ${mono}`, '300 100px system-ui,sans-serif', `400 100px ${mono}`];
  return faces.flatMap((face) => {
    ink.font = face;
    return Array.from({ length: 95 }, (_, i) => Math.round(ink.measureText(String.fromCharCode(32 + i)).width * 100) / 10_000);
  });
}

function framed(frame) {
  const slot = frame.surfaces.find((s) => s.slotId === PANE);
  pane.hidden = !slot?.visible;
  if (slot?.visible) {
    const [x, y, w, h] = slot.rect.map(Math.round);
    Object.assign(pane.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  }
  for (let line; (line = ui.take(0)); ) port.postMessage(line);
  const next = ui.take(1);
  if (next) showPane(JSON.parse(next));
  showCursor(JSON.parse(ui.take(2)));
  if (ui.call('raven_settle', undefined, BigInt(Math.round(performance.now() * 1e6)))) soon();
}

function look() {
  root.dataset.look = light.matches ? 'light' : 'dark';
  if (!ui) return;
  ui.call('raven_look', JSON.stringify({ dark: !light.matches, narrow: narrow.matches }));
  soon();
}
light.addEventListener('change', look);
narrow.addEventListener('change', look);
look();

async function begin(settings) {
  const encoded = document.getElementById('wasm');
  const wasm = Uint8Array.from(atob(encoded.textContent), (c) => c.charCodeAt(0));
  encoded.remove();
  await start({
    wasm,
    opened(opened, again) {
      ui = opened;
      draw = again;
      const ok = ui.call('raven_start', JSON.stringify({ dark: !light.matches, narrow: narrow.matches, base: settings.base ?? null, head: settings.head ?? null, widths: widths() }));
      if (!ok) throw Error('The page couldn’t start');
    },
    framed,
  });
  port.onmessage = ({ data }) => {
    if (data?.closed) { document.getElementById('error').className = 'bar'; fail(data.closed); return; }
    if (!ui.call('raven_receive', String(data))) console.warn('raven: not a message of this version', String(data).slice(0, 200));
    soon();
  };
}

// Whoever holds the frame gives it one port, and the revisions to compare (docs: README.md, "The frame").
addEventListener('message', (event) => {
  if (port || event.source !== parent || event.data?.raven !== 1 || !event.ports[0]) return;
  port = event.ports[0];
  begin(event.data).catch(fail);
});
if (parent === window) fail('This page needs a program around it that talks to `raven host`: bun blood/web/serve.ts');
else parent.postMessage({ raven: 1, ready: true }, '*');
