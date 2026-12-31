// What Blood says is in a panel, as elements. Text becomes text, never markup; a control sends back the
// message Blood gave it.
export const el = (tag, className = '', text = '') => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== '') e.textContent = text;
  return e;
};
const DAY = 86_400_000;
const when = (ms) => {
  const t = el('time', '', new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
  t.dateTime = new Date(ms).toISOString();
  return t;
};
const ago = (ms) => {
  const days = Math.floor((Date.now() - ms) / DAY);
  if (days < 1) return 'today';
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  if (days < 63) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.round(days / 30.4)} months ago`;
  return `${Math.round(days / 365)} year${days < 548 ? '' : 's'} ago`;
};

/** `tell` hands a message to Blood; `host` has what only the page around the panels can do. */
export function blocks(tell, host) {
  const button = (a, className = 'act') => {
    const b = el('button', className, a.label);
    b.type = 'button';
    b.disabled = !!a.off;
    b.classList.toggle('main', !!a.main && !a.off);
    b.classList.toggle('on', !!a.on);
    if (a.on) b.ariaPressed = 'true';
    if (a.title) { b.title = a.title; if (a.label.length < 3) b.ariaLabel = a.title; }
    b.onclick = (event) => { event.stopPropagation(); tell(event.shiftKey && a.shifted ? a.shifted : a.message); };
    return b;
  };
  const actions = (list, className = 'acts') => {
    const e = el('div', className);
    e.append(...list.map((a) => button(a)));
    return e;
  };
  /** A paragraph for each block of plain text, with what is in backticks as code. */
  const prose = (text) => text.split(/\n\s*\n/).map((para) => {
    const p = el('p', 'body');
    para.split('`').forEach((piece, i) => { if (piece) p.append(i % 2 ? el('code', '', piece) : piece); });
    return p;
  });
  const card = (label, tag, className) => {
    const e = el('article', `card ${className}`);
    const head = el('header');
    head.append(el('strong', '', label));
    if (tag) head.append(el('span', 'tag', tag));
    e.append(head);
    return e;
  };
  const said = (r) => {
    const e = el('div', 'reply');
    const head = el('header');
    head.append(el('b', '', r.author), when(r.at_ms));
    e.append(head, rich(r.text));
    return e;
  };
  const thread = (list) => list.map((q) => {
    const e = el('div', 'asked');
    e.append(...prose(q.body));
    if (q.state) e.append(el('span', 'tag', q.state));
    if (q.reply) e.append(said(q.reply));
    if (q.actions.length) e.append(actions(q.actions));
    return e;
  });

  // Markdown

  const TAGS = { quote: 'blockquote', bullets: 'ul', numbers: 'ol', item: 'li', row: 'tr', head_cell: 'th', cell: 'td' };
  function link(url) {
    let to;
    try { to = new URL(url); } catch { to = undefined; }
    if (to && ['http:', 'https:', 'mailto:'].includes(to.protocol)) {
      const a = el('a');
      a.href = to.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = to.href;
      return a;
    }
    const path = decodeURIComponentSafe(url.split('#')[0]).replace(/^\.?\//, '');
    if (!path || /^[\w+.-]+:/.test(url)) return el('span');
    const b = el('button', 'link');
    b.type = 'button';
    b.title = path;
    b.onclick = () => tell({ type: 'go', place: { path, side: 'head', line: 1, column: 0 } });
    return b;
  }
  function rich({ plain, pieces, diagrams }) {
    const top = el('div', 'markdown');
    if (!pieces) { top.append(...prose(plain)); return top; }
    const open = [top];
    for (const p of pieces) {
      const at = open.at(-1);
      switch (p.is) {
        case 'start': {
          const e = el(TAGS[p.tag] ?? p.tag);
          // A heading of a text isn't one of the page's.
          at.append(e);
          open.push(e);
          break;
        }
        case 'numbered': { const e = el('ol'); e.start = p.from; at.append(e); open.push(e); break; }
        case 'link': { const a = link(p.url); at.append(a); open.push(a); break; }
        case 'end': if (open.length > 1) open.pop(); break;
        case 'text': at.append(p.text); break;
        case 'code': at.append(el('code', '', p.text)); break;
        case 'block': {
          const pre = el('pre', 'block');
          const lines = p.text.replace(/\n$/, '').split('\n');
          lines.forEach((line, i) => { if (i) pre.append('\n'); paint(pre, line, p.tokens?.lines[i]); });
          at.append(pre);
          break;
        }
        case 'diagram': {
          const drawn = diagrams.find((d) => d.source === p.source);
          if (drawn?.diagram) at.append(diagram(drawn.diagram));
          else {
            const pre = el('pre', 'block', p.source);
            if (drawn?.fault) at.append(el('p', 'say bad', `This diagram can’t be drawn. ${drawn.fault}`));
            at.append(pre);
          }
          break;
        }
        case 'task': { const box = el('input'); box.type = 'checkbox'; box.checked = p.done; box.disabled = true; at.append(box, ' '); break; }
        case 'rule': at.append(el('hr')); break;
        case 'break': at.append(el('br')); break;
      }
    }
    return top;
  }
  const SVG = 'http://www.w3.org/2000/svg';
  const shape = (tag, attributes) => {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attributes)) if (v !== undefined) e.setAttribute(k, v);
    return e;
  };
  /** One of the page's inks by its name, or a colour the diagram names. */
  const inkOf = (ink) => (/^#[0-9a-f]{3,8}$/i.test(ink) ? ink : `var(--ink-${ink.replace(/[^a-z-]/g, '')})`);
  function diagram(d) {
    const box = el('figure', 'diagram');
    const svg = shape('svg', { viewBox: `0 0 ${d.width} ${d.height}`, width: d.width, height: d.height, role: 'img', 'aria-label': d.title || `A ${d.kind} diagram: ${d.shapes.filter((s) => s.is === 'text').map((s) => s.text).join(', ').slice(0, 400)}` });
    for (const s of d.shapes) {
      let e;
      if (s.is === 'rect') { e = shape('rect', { x: s.x, y: s.y, width: s.w, height: s.h, rx: s.radius }); e.style.fill = inkOf(s.ink); }
      else if (s.is === 'path') {
        e = shape('path', { d: s.d });
        if (s.width > 0) { e.style.fill = 'none'; e.style.stroke = inkOf(s.ink); e.style.strokeWidth = s.width; if (s.dash > 0) e.style.strokeDasharray = String(s.dash); }
        else e.style.fill = inkOf(s.ink);
      } else {
        e = shape('text', { x: s.x, y: s.y, 'text-anchor': s.anchor, 'font-size': s.size, 'font-weight': s.bold ? 600 : undefined, 'font-style': s.italic ? 'italic' : undefined });
        e.textContent = s.text;
        e.style.fill = inkOf(s.ink);
      }
      svg.append(e);
    }
    box.append(svg);
    if (d.title) box.append(el('figcaption', '', d.title));
    return box;
  }

  // Code

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  /** `runs` are bytes of UTF-8: start, end, and tone times two, plus one for a name (`raven.contract.Tokens`). */
  function paint(to, text, runs) {
    if (!runs?.length) { to.append(text); return; }
    // Most lines have a character for each byte.
    let at = 0;
    // eslint-disable-next-line no-control-regex
    const plain = /^[\x00-\x7f]*$/.test(text);
    const bytes = plain ? undefined : encoder.encode(text);
    const cut = (a, b) => (plain ? text.slice(a, b) : decoder.decode(bytes.subarray(a, b)));
    const end = plain ? text.length : bytes.length;
    for (let i = 0; i + 2 < runs.length; i += 3) {
      const [from, till, tone] = [runs[i], Math.min(runs[i + 1], end), runs[i + 2]];
      if (from < at || till <= from) continue;
      if (from > at) to.append(cut(at, from));
      const name = tone % 2 === 1;
      const span = el(name ? 'a' : 'span', `t${tone >> 1}`, cut(from, till));
      if (name) span.dataset.col = from;
      to.append(span);
      at = till;
    }
    if (at < end) to.append(cut(at, end));
  }

  const make = {
    code(b) {
      const e = el('div', b.lanes ? 'code lanes' : 'code');
      e.style.containIntrinsicHeight = `auto calc(${b.rows.length} * var(--row))`;
      const words = b.find.toLowerCase();
      b.rows.forEach((r, i) => {
        const row = el('div', `row ${r.kind}`);
        row.dataset.row = b.first + i;
        if (b.lanes) {
          const lane = el('span', 'lane');
          if (r.lane) {
            const c = button({ label: r.lane.name, message: r.lane.message, title: '' }, 'link');
            c.title = `${r.lane.title}, ${ago(r.lane.at_ms)}`;
            lane.append(c);
          }
          row.append(lane);
        }
        const text = el('span', 't');
        if (words && r.text.toLowerCase().includes(words)) row.classList.add('found');
        paint(text, r.text, r.colours);
        row.append(el('span', 'n', r.base ?? ''), el('span', 'n', r.head ?? ''), el('span', 'sign', { add: '+', delete: '−' }[r.kind] ?? ''), text);
        e.append(row);
      });
      return e;
    },
    gap(b) {
      const e = el('div', 'gap');
      if (b.action) e.append(button(b.action, 'link'));
      e.append(el('span', '', b.text));
      return e;
    },
    fold(b) {
      const e = el('div', 'fold');
      const why = prose(b.why)[0] ?? el('p');
      e.append(el('span', 'tag', b.text), why, button(b.action, 'link'));
      return e;
    },
    unit(b) {
      const e = el('div', 'unit');
      e.append(el('h2', '', b.name), el('span', 'plus', `+${b.additions}`), el('span', 'minus', `−${b.deletions}`));
      if (b.seen === 'changed') e.append(el('span', 'tag warn', 'changed since you viewed it'));
      e.append(...b.actions.map((a) => button(a)));
      return e;
    },
    thread(b) {
      const e = card(b.label, b.tag, b.question ? 'question' : 'comment');
      e.firstChild.append(when(b.at_ms));
      if (b.quote) e.append(el('pre', 'quote', b.quote));
      e.append(...prose(b.body));
      for (const reply of b.replies) e.append(said(reply));
      if (b.actions.length) e.append(actions(b.actions));
      return e;
    },
    note(b) {
      const e = card(b.label, '', 'note');
      e.firstChild.append(el('span', 'tag', b.author));
      if (b.stale) { const [what, ...was] = b.stale.split('\n'); e.append(el('p', 'say bad', what)); if (was.length) e.append(el('pre', 'quote', was.join('\n'))); }
      e.append(...prose(b.body), ...thread(b.thread));
      if (b.actions.length) e.append(actions(b.actions));
      return e;
    },
    talk(b) {
      const e = el('div', 'talk');
      if (b.label) e.append(el('p', 'say', b.label));
      if (b.was) e.append(el('pre', 'quote', b.was));
      e.append(...thread(b.thread));
      if (b.actions.length) e.append(actions(b.actions));
      return e;
    },
    draft(b) {
      const e = card(b.label, '', 'draft');
      const quote = el('pre', 'quote');
      e.append(quote);
      const box = el('textarea');
      box.value = b.text;
      box.placeholder = b.hint;
      box.oninput = () => tell({ type: 'typed', draft: b.draft, text: box.value });
      box.onkeydown = (k) => {
        if (k.isComposing) return;
        if (k.key === 'Enter' && (k.ctrlKey || k.metaKey)) { k.preventDefault(); e.save.click(); }
        if (k.key === 'Escape') { k.stopPropagation(); box.blur(); host.take(e); }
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
    heading(b) {
      const e = el('h2', 'heading', b.text);
      if (b.count) e.append(el('span', 'tag', b.count));
      return e;
    },
    say: (b) => el('p', b.bad ? 'say bad' : 'say', b.text),
    snippet: (b) => el('pre', 'snippet', b.text),
    sentence(b) {
      const e = el('p', 'say sentence');
      for (const p of b.parts) e.append(p.message ? button({ label: p.text, message: p.message }, 'link') : p.text);
      return e;
    },
    markdown(b) { const e = rich(b.text); e.classList.add('page'); return e; },
    keys(b) {
      const e = el('dl', 'keys');
      for (const k of b.keys) e.append(el('dt', '', k.key), el('dd', '', k.does));
      return e;
    },
    places(b) {
      const e = el('ul', 'places');
      for (const i of b.items) {
        const li = el('li', i.on ? 'on' : '');
        const what = i.message ? button({ label: '', message: i.message }, 'place') : el('div', 'place');
        what.append(el('span', 'where', i.label));
        if (i.tag) what.append(el('span', 'tag', i.tag));
        if (i.code) what.append(el('code', '', i.code));
        if (i.detail) { const d = el('span', 'detail'); d.append(...(prose(i.detail)[0]?.childNodes ?? [])); what.append(d); }
        li.append(what);
        if (i.actions.length) li.append(actions(i.actions));
        e.append(li);
      }
      return e;
    },
    field(b) {
      const e = el('label', 'field', b.label);
      const input = el('input');
      input.value = b.text;
      input.placeholder = b.hint;
      input.oninput = () => tell({ type: 'set', field: b.field, text: input.value });
      input.onkeydown = (k) => { if (k.key === 'Enter' && !k.isComposing) { k.preventDefault(); tell(b.submit); } if (k.key === 'Escape') input.blur(); };
      e.append(input);
      e.update = (now) => { if (document.activeElement !== input || !now.text) input.value = now.text; };
      return e;
    },
    choice(b) {
      const e = el('fieldset', 'choice');
      e.append(el('legend', '', b.label));
      for (const o of b.options) {
        const l = el('label');
        const r = el('input');
        r.type = 'radio';
        r.name = b.id;
        r.checked = o.value === b.chosen;
        r.onchange = () => tell({ type: 'set', field: b.field, text: o.value });
        l.append(r, o.label);
        e.append(l);
      }
      e.update = () => {};
      return e;
    },
    find(b) {
      const e = el('div', 'find');
      const input = el('input');
      input.type = 'search';
      input.ariaLabel = 'Find in this file';
      input.placeholder = 'Find in this file';
      input.value = b.text;
      const tally = el('span', 'tag', b.tally);
      tally.setAttribute('role', 'status');
      input.oninput = () => tell({ type: 'find_text', text: input.value });
      input.onkeydown = (k) => {
        if (k.isComposing) return;
        if (k.key === 'Enter') { k.preventDefault(); tell({ type: 'find_next', forward: !k.shiftKey }); }
        if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); host.take(e); tell({ type: 'back' }); }
      };
      e.append(input, tally, button({ label: 'Previous', message: { type: 'find_next', forward: false } }), button({ label: 'Next', message: { type: 'find_next', forward: true } }), button({ label: 'Close', message: { type: 'back' } }));
      e.update = (now) => { tally.textContent = now.tally; if (input.value !== now.text) input.value = now.text; };
      e.fresh = () => { input.focus({ preventScroll: true }); input.select(); };
      return e;
    },
    text(b) {
      const e = el('div', 'text');
      const pre = el('pre', '', b.text);
      const status = el('span', 'tag');
      status.setAttribute('role', 'status');
      const row = el('div', 'acts');
      const copy = el('button', 'act', 'Copy');
      const save = el('button', 'act', 'Save as a file');
      const done = (what) => { status.textContent = what; tell({ type: 'exported' }); };
      copy.disabled = save.disabled = b.off;
      copy.onclick = () => {
        // A frame without an origin has no clipboard of its own; the old way works on a press.
        const chosen = getSelection();
        chosen.selectAllChildren(pre);
        let copied = false;
        const put = (event) => { event.clipboardData.setData('text/plain', b.text); event.preventDefault(); copied = true; };
        document.addEventListener('copy', put, { once: true });
        const ok = document.execCommand('copy');
        document.removeEventListener('copy', put);
        if (ok && copied) done('Copied');
        else status.textContent = 'This browser didn’t allow it. The text is selected: copy it with Ctrl or Cmd + C.';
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
      row.append(copy, ...(b.save ? [save] : []), status);
      e.append(pre, row);
      return e;
    },
    actions: (b) => actions(b.actions, 'acts wide'),
  };
  return { make, button };
}
function decodeURIComponentSafe(text) { try { return decodeURIComponent(text); } catch { return text; } }

/** Keeps the elements of one panel the ones they were, with their selection and focus, while their block is as it was. */
export class Blocks {
  constructor(scroller, make) {
    this.scroller = scroller;
    this.make = make;
    this.elements = new Map(); // a block's id to { json, el }
    this.key = '';
    this.scrolls = new Map();
    this.rows = new Map(); // a row's number to its element
    this.drawn = { from: -1, to: -1, reveal: 0 };
  }

  show(key, list) {
    const { scroller, elements } = this;
    const other = key !== this.key;
    if (other) this.scrolls.set(this.key, scroller.scrollTop);
    // What is gone goes first. Otherwise all that follows it is moved, and an element that moves loses its focus.
    const kept = new Set(list.map((b) => b.id));
    for (const [id, { el: e }] of elements) if (!kept.has(id)) { e.remove(); elements.delete(id); }
    const fresh = [];
    let at = scroller.firstChild;
    for (const b of list) {
      const json = JSON.stringify(b);
      let have = elements.get(b.id);
      if (have && have.json !== json) {
        if (have.el.update) have.el.update(b);
        else {
          const e = this.make[b.type](b);
          // A button that is still there keeps the focus, so that it can be pressed again.
          const held = have.el.contains(document.activeElement) ? document.activeElement.textContent : undefined;
          have.el.replaceWith(e);
          if (held) [...e.querySelectorAll('button')].find((x) => x.textContent === held && !x.disabled)?.focus({ preventScroll: true });
          if (have.el === at) at = e;
          have.el = e;
        }
        have.json = json;
      }
      if (!have) {
        have = { json, el: this.make[b.type](b) };
        elements.set(b.id, have);
        if (have.el.fresh) fresh.push(have.el);
      }
      if (have.el === at) at = at.nextSibling;
      else scroller.insertBefore(have.el, at);
    }
    this.rows = new Map([...scroller.querySelectorAll('.row')].map((e) => [Number(e.dataset.row), e]));
    this.drawn.from = -1;
    if (other) scroller.scrollTop = this.scrolls.get(key) ?? 0;
    this.key = key;
    // A box that just opened takes the keys; the ones that came back with their file don't.
    if (!other && fresh.length) fresh.at(-1).fresh();
  }

  /** The chosen lines. Brings them into view when Blood asked for that since. */
  choose(c) {
    const { drawn, rows, scroller } = this;
    if (c.from !== drawn.from || c.to !== drawn.to) {
      for (const e of scroller.querySelectorAll('.chosen')) e.classList.remove('chosen');
      for (let r = c.from; r <= c.to; r++) rows.get(r)?.classList.add('chosen');
      drawn.from = c.from;
      drawn.to = c.to;
    }
    if (c.reveal === drawn.reveal || !rows.has(c.at)) return;
    drawn.reveal = c.reveal;
    const row = rows.get(c.at);
    // Twice: rows out of sight have a guessed height until they are near.
    for (let i = 0; i < 2; i++) {
      const box = row.getBoundingClientRect(), view = scroller.getBoundingClientRect();
      if (box.top < view.top + 48) scroller.scrollTop += box.top - view.top - 90;
      else if (box.bottom > view.bottom - 24) scroller.scrollTop += box.bottom - view.bottom + Math.min(160, view.height / 3);
    }
  }
}
