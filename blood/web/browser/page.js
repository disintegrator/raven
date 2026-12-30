// The browser's part of the page. Blood decides everything; here is what only a browser can do: elements,
// scrolling, keys and clicks, and a way to whoever runs the host.
import * as offline from './offline.js';
import * as live from './live.js';
import * as dev from './dev.js';
import * as pi from './pi.js';
import { FONTS } from 'built:js/render.js';
import { start } from 'built:js/host.js';
import { Blocks, blocks } from './blocks.js';
import { Plane } from './plane.js';

const adapters = [offline, live, dev, pi];
offline.keepSource();

const PANE = 1; // view.blood
const pane = document.getElementById('pane');
const over = document.getElementById('over');
const root = document.documentElement;
const light = matchMedia('(prefers-color-scheme: light)');
const NARROW = 820;

const fail = (error, bar) => {
  const e = document.getElementById('error');
  e.hidden = false;
  e.className = bar ? 'bar' : '';
  let text = error?.message ?? String(error);
  if (/WebAssembly/.test(text) && /Content Security Policy|unsafe-eval|blocked/i.test(text)) text = 'This program’s page doesn’t allow WebAssembly here. Update its Raven plugin.';
  e.textContent = text;
};

let ui;
let draw = () => {};
let link;
let pending = false;
let keeping = 0;

/** One frame for however many messages come at once. */
function soon() {
  if (pending) return;
  pending = true;
  queueMicrotask(() => { pending = false; draw(); });
}
function tell(message, quiet) {
  if (!ui || ui.dead) return;
  if (!quiet) plane.sync();
  // The program around the page shows what is sent, asks and sends it itself.
  if (message.type === 'prepare' && link?.answer) { void answer(message); return; }
  ui.call('raven_do', JSON.stringify(message));
  if (quiet) return;
  soon();
  // Where the reviewer is, is kept as they go, and at most twice a second. What they arranged, such as a
  // view or a panel, Blood keeps at once (`arranges`, app/update.blood).
  keeping ||= setTimeout(keep, Math.max(0, kept + 500 - performance.now()));
}
let kept = 0;
const keep = () => { keeping = 0; kept = performance.now(); if (ui && !ui.dead) { plane.sync(); ui.call('raven_do', '{"type":"keep"}'); soon(); } };
addEventListener('pagehide', () => { keep(); if (ui && !ui.dead) draw(); });

let snapshot = '';
let answering = false;
async function answer({ decision, again }) {
  if (answering) return;
  answering = true;
  try {
    const review = await link.answer({ decision, snapshot_id: snapshot, ...(again?.length ? { ids: again } : {}) });
    if (review) hear(JSON.stringify({ type: 'event', event: { type: 'review_changed', review } }));
    tell({ type: 'answered' });
  } catch (error) {
    tell({ type: 'answered', fault: error?.message ?? String(error) });
  } finally {
    answering = false;
  }
}

function hear(line) {
  if (!ui || ui.dead) return;
  if (!ui.call('raven_receive', line)) console.warn('raven: not a message of this version', line.slice(0, 200));
  soon();
}

// The canvas, and what is over it

const parts = blocks(tell, { take: (e) => e.closest('.scroller')?.focus({ preventScroll: true }) });
const plane = new Plane(pane, parts, tell);
const sheet = new Blocks(over, parts.make);

function showNext(next) {
  if (next.is === 'canvas') plane.show(next.canvas);
  else if (next.is === 'over') {
    const was = !over.hidden;
    over.hidden = !next.blocks.length;
    pane.inert = !over.hidden;
    if (over.hidden) { sheet.show('', []); if (was) plane.panels.get(plane.focus)?.scroller.focus({ preventScroll: true }); return; }
    const other = sheet.key !== next.key;
    sheet.show(next.key, next.blocks);
    if (other) over.focus({ preventScroll: true });
  } else plane.panels.get(next.id)?.blocks.show(next.key, next.blocks);
}

/** Underlays the chosen name wherever it is in its line, without touching the text. */
function underlay(cursors) {
  if (!globalThis.CSS?.highlights) return;
  CSS.highlights.delete('word');
  const ranges = [];
  for (const c of cursors) {
    if (!c.word) continue;
    const text = plane.panels.get(c.id)?.blocks.rows.get(c.at)?.querySelector('.t');
    if (!text) continue;
    for (const m of text.textContent.matchAll(NAME)) {
      if (m[0] !== c.word) continue;
      const r = new Range();
      if (place(r, 'setStart', text, m.index) && place(r, 'setEnd', text, m.index + c.word.length)) ranges.push(r);
    }
  }
  if (ranges.length) CSS.highlights.set('word', new Highlight(...ranges));
}
/** An end of a range, so many characters into an element's text. */
function place(range, end, within, offset) {
  const walk = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
  for (let node; (node = walk.nextNode()); offset -= node.data.length) {
    if (offset <= node.data.length) { range[end](node, offset); return true; }
  }
  return false;
}
const NAME = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
/** The name before a dot: `bufio` in `bufio.NewScanner`. */
const QUALIFIER = /([\p{L}_$][\p{L}\p{N}_$]*)\s*\??\.\s*$/u;

/** The name under the pointer, and where it is in its line. */
function nameAt(event, text) {
  const at = document.caretPositionFromPoint?.(event.clientX, event.clientY) ?? null;
  const range = at ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = at?.offsetNode ?? range?.startContainer;
  if (!node || !text.contains(node)) return null;
  const before = new Range();
  before.setStart(text, 0);
  before.setEnd(node, at?.offset ?? range.startOffset);
  const offset = before.toString().length;
  const line = text.textContent;
  for (const m of line.matchAll(NAME)) {
    if (m.index > offset || offset > m.index + m[0].length) continue;
    const start = line.slice(0, m.index);
    return { name: m[0], qualifier: QUALIFIER.exec(start)?.[1] ?? '', column: new TextEncoder().encode(start).length };
  }
  return null;
}
const rowAt = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.('.row');
/** A panel's own code has places in the review; a diff of a commit has none (`FAR`, trips.blood). */
const isOwn = (row) => row && Number(row.dataset.row) < 1e9;

pane.addEventListener('pointerdown', (event) => {
  const panel = event.target.closest?.('.panel');
  if (panel && !event.target.closest('.card-of')) tell({ type: 'focus', panel: Number(panel.dataset.panel) });
}, { capture: true });
pane.addEventListener('focusin', (event) => {
  const panel = event.target.closest?.('.panel');
  if (panel && Number(panel.dataset.panel) !== plane.focus && !pane.classList.contains('map')) tell({ type: 'focus', panel: Number(panel.dataset.panel) });
});
pane.addEventListener('click', (event) => {
  const row = rowAt(event.target);
  if (!isOwn(row) || event.target.closest('button')) return;
  const n = Number(row.dataset.row);
  const chosen = getSelection();
  if (event.shiftKey) {
    chosen.removeAllRanges();
    tell({ type: 'row', row: n, extend: true });
    return;
  }
  if (!chosen.isCollapsed) {
    const a = rowAt(chosen.anchorNode), z = rowAt(chosen.focusNode);
    if (isOwn(a) && isOwn(z) && a !== z && a.closest('.panel') === z.closest('.panel')) { tell({ type: 'rows', from: Number(a.dataset.row), to: Number(z.dataset.row) }); return; }
  }
  const text = event.target.closest('.t');
  const name = text ? nameAt(event, text) : null;
  // A name the engine knows for one opens at a click. The second click of two, which selects it, opens nothing more.
  const known = event.target.tagName === 'A' && event.detail === 1 && chosen.isCollapsed;
  tell(name ? { type: 'word', row: n, ...name, open: known || event.ctrlKey || event.metaKey } : { type: 'row', row: n, extend: false });
});
// Shift-click chooses lines; the browser would select text for it.
pane.addEventListener('mousedown', (event) => { if (event.shiftKey && isOwn(rowAt(event.target))) event.preventDefault(); });

const KEYS = new Set([...'jknpvVfborcauteimhlJKxXws?/', 'Escape', 'ArrowDown', 'ArrowUp', 'Enter']);
addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || !KEYS.has(event.key)) return;
  // Enter presses what has the focus. Only the map, with nothing pressed, takes it.
  if (event.key === 'Enter' && (event.target.closest?.('button, a') || !pane.classList.contains('map'))) return;
  // What is over the canvas scrolls by the arrows, as any text.
  if (event.key.startsWith('Arrow') && !over.hidden) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat && !/^[jknp]$|^Arrow/.test(event.key)) return;
  tell({ type: 'key', key: event.shiftKey && event.key.startsWith('Arrow') ? `Shift+${event.key}` : event.key });
}, { capture: true });

// Blood's frame

/** How wide each character is in each of Blood's faces, as a part of the font's size (`ui.web.Measured`). */
const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function widths() {
  const { ui: words, mono } = FONTS;
  return [`400 100px ${words}`, `500 100px ${words}`, `600 100px ${words}`, `700 100px ${words}`, `400 100px ${mono}`, `300 100px ${words}`, `400 100px ${mono}`].flatMap((face) => {
    ink.font = face;
    return Array.from({ length: 95 }, (_, i) => Math.round(ink.measureText(String.fromCharCode(32 + i)).width * 100) / 10_000);
  });
}
/** What Blood paints with, from the page's own style: any CSS colour comes out as 0xRRGGBB, over the page's ground. */
function paint() {
  const style = getComputedStyle(root);
  const read = (name) => {
    ink.fillStyle = '#000';
    ink.fillStyle = style.getPropertyValue('--bg');
    ink.fillRect(0, 0, 1, 1);
    ink.fillStyle = style.getPropertyValue(name);
    ink.fillRect(0, 0, 1, 1);
    const [r, g, b] = ink.getImageData(0, 0, 1, 1).data;
    return (r << 16) | (g << 8) | b;
  };
  return {
    bg: read('--bg'), raised: read('--raised'), hover: read('--hover'), chosen: read('--held'), line: read('--line'), text: read('--text'), muted: read('--muted'),
    accent: read('--accent'), on_accent: read('--on-accent'), added: read('--added'), removed: read('--removed'), warn: read('--warn'), note: read('--note'),
    scale: (parseFloat(style.getPropertyValue('--font-size')) || 13) / 13,
  };
}

/** The look of the program around the page, whole each time (`pi.js` says which names). */
let given;
const VARS = {
  surface0: '--bg', surface1: '--raised', surface2: '--hover', border: '--line', foreground: '--text', foregroundMuted: '--muted', accent: '--accent', accentForeground: '--on-accent',
  statusSuccess: '--added', statusWarning: '--warn', statusDanger: '--removed', fontUi: '--ui', fontMono: '--mono', shadow: '--shadow',
  uiFontSize: '--font-size', smallFontSize: '--small', codeFontSize: '--code-size', codeLineHeight: '--row', controlHeight: '--control', smallControlHeight: '--small-control',
  controlRadius: '--radius', panelRadius: '--panel-radius', controlGap: '--gap', controlPadding: '--pad', contentGap: '--inset',
};
const isDark = () => given?.dark ?? !light.matches;
const isNarrow = () => innerWidth < NARROW;
function wear() {
  root.dataset.look = isDark() ? 'dark' : 'light';
  for (const [name, own] of Object.entries(VARS)) {
    const value = given?.vars?.[name];
    if (value === undefined) root.style.removeProperty(own);
    else root.style.setProperty(own, typeof value === 'number' ? `${value}px` : value);
  }
  const style = getComputedStyle(root);
  FONTS.ui = style.getPropertyValue('--ui').trim();
  FONTS.mono = style.getPropertyValue('--mono').trim();
}
const looks = () => ({ dark: isDark(), narrow: isNarrow(), paint: paint(), widths: widths() });
function look() {
  wear();
  if (!ui || ui.dead) return;
  ui.call('raven_look', JSON.stringify(looks()));
  soon();
}
light.addEventListener('change', look);
let wasNarrow = isNarrow();
addEventListener('resize', () => { if (isNarrow() !== wasNarrow) { wasNarrow = isNarrow(); look(); } });

let size = '';
function framed(frame) {
  const slot = frame.surfaces.find((s) => s.slotId === PANE);
  const box = document.getElementById('box');
  box.hidden = !slot?.visible;
  if (slot?.visible) {
    const [x, y, w, h] = slot.rect.map(Math.round);
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    const now = `${w} ${h}`;
    if (now !== size) { size = now; tell({ type: 'sized', w, h }); }
  }
  for (let line; (line = ui.take(0)); ) link.send(line);
  for (let next; (next = ui.take(1)); ) showNext(JSON.parse(next));
  const cursors = JSON.parse(ui.take(2));
  for (const c of cursors) plane.panels.get(c.id)?.blocks.choose(c);
  underlay(cursors);
  const file = ui.take(3);
  if (file) {
    try { offline.saveShared(file, ui.take(4)); tell({ type: 'told', text: 'Handed to the browser to save' }); } catch (error) { tell({ type: 'told', text: error.message, bad: true }); }
  }
  if (ui.call('raven_settle', undefined, BigInt(Math.round(performance.now() * 1e6)))) soon();
}

// Whoever runs the host

const encoded = document.getElementById('wasm');
const bytes = Uint8Array.from(atob(encoded.textContent), (c) => c.charCodeAt(0));
encoded.remove();
let ready;
const wasm = new Promise((resolve, reject) => { ready = { resolve, reject }; });

const waiting = [];
const page = {
  line(text) {
    // The program around the page is asked about a snapshot by its name.
    if (link?.answer && text.includes('"opened"')) snapshot = JSON.parse(text).answer?.change?.snapshot_id ?? snapshot;
    if (ui) hear(text); else waiting.push(text);
  },
  closed(why, { again } = {}) {
    fail(why, true);
    if (!again) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'act';
    b.textContent = 'Load again';
    b.onclick = again;
    document.getElementById('error').append(b);
  },
  look(next) { given = next; look(); },
  /** The page's own module, for a host in it. */
  wasm: () => wasm,
};

async function begin() {
  const adapter = adapters.find((a) => a.here());
  if (!adapter) throw new Error('This page needs a program around it that runs `raven host`: open it with `raven serve`.');
  wear();
  const module = await WebAssembly.compile(bytes);
  // A host in this module has one of its own: a fault in it is not the page's.
  if (adapter.name === 'offline') ready.resolve({ exports: (await WebAssembly.instantiate(module, {})).exports });
  link = await adapter.connect(page);
  const { settings = {} } = link;
  if (settings.look) given = settings.look;
  await document.fonts?.ready;
  wear();
  document.title = settings.title ?? 'Raven';
  await start({
    wasm: bytes,
    opened(opened, again) {
      ui = opened;
      draw = again;
      const ok = ui.call('raven_start', JSON.stringify({
        looks: looks(), base: settings.base ?? null, head: settings.head ?? null,
        around: { queue: !!settings.queue, answers: !!link.answer, downloads: !!settings.downloads, who: settings.who ?? '' },
      }));
      if (!ok) throw new Error('The page couldn’t start');
    },
    framed,
  });
  if (settings.modals) addEventListener('beforeunload', (event) => { if (plane.unsaved) event.preventDefault(); });
  for (const line of waiting.splice(0)) hear(line);
  link.focus?.();
}
begin().catch((error) => { ready.reject(error); fail(error); });
wasm.catch(() => {});
