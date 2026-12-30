// The canvas in the browser: panels where Blood says they lie, on a plane that scrolls. Where to scroll to
// is Blood's too; here is only how it gets there, and what the person's own scrolling comes to.
import { Blocks, el } from './blocks.js';

const SVG = 'http://www.w3.org/2000/svg';
/** The wheel has been still this long when a scroll is over. */
const IDLE = 160;
/** A scroll of ours that hasn't arrived by then was stopped. */
const GLIDE = 1500;

export class Plane {
  constructor(root, { make, button }, tell) {
    this.root = root;
    this.make = make;
    this.button = button;
    this.tell = tell;
    this.sizer = el('div', 'sizer');
    this.plane = el('div', 'plane');
    this.links = document.createElementNS(SVG, 'svg');
    this.links.classList.add('links');
    this.links.setAttribute('aria-hidden', 'true');
    this.ghost = el('p', 'ghost', 'Click a name in the code: where it is defined and used opens here, beside it. What you look up from there goes on along this lane. M shows everything that is open.');
    this.empty = el('p', 'empty');
    this.plane.append(this.links, this.ghost);
    this.sizer.append(this.plane);
    root.append(this.sizer, this.empty);
    this.panels = new Map(); // an id to { el, head, blocks, json }
    this.moves = 0;
    this.focus = 0;
    this.goal = undefined;
    this.unsaved = false;
    this.said = { x: 0, y: 0 };
    let timer = 0;
    root.addEventListener('scroll', () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.settled(), IDLE);
    }, { passive: true });
    for (const own of ['wheel', 'touchstart', 'pointerdown']) root.addEventListener(own, () => { this.goal = undefined; }, { passive: true });
  }

  /** Blood goes by where the view is: it is told before anything else that happens. */
  sync() {
    const { scrollLeft: x, scrollTop: y } = this.root;
    // On the way somewhere, the view is as good as there.
    if (this.goal || (x === this.said.x && y === this.said.y)) return;
    this.said = { x, y };
    this.tell({ type: 'scrolled', x, y }, true);
  }
  settled() {
    const { scrollLeft: x, scrollTop: y } = this.root;
    if (this.goal) {
      const there = Math.abs(x - this.goal.x) <= 1.5 && Math.abs(y - this.goal.y) <= 1.5;
      if (!there && performance.now() < this.goal.until) return;
      this.goal = undefined;
      if (there) { this.said = { x, y }; return; }
    }
    if (x === this.said.x && y === this.said.y) return;
    this.said = { x, y };
    this.tell({ type: 'settled', x, y });
  }

  show(c) {
    const { root, plane, sizer } = this;
    this.unsaved = c.unsaved;
    const said = document.getElementById('said');
    said.setAttribute('role', c.bad ? 'alert' : 'status');
    if (said.textContent !== c.said) said.textContent = c.said;
    root.classList.toggle('map', c.map);
    this.empty.textContent = c.empty;
    this.empty.hidden = !c.empty;
    sizer.hidden = !c.panels.length;
    Object.assign(sizer.style, { width: `${c.w}px`, height: `${c.h}px` });
    plane.style.transform = c.map ? `translate(${c.left}px,${c.top}px) scale(${c.scale})` : '';
    plane.style.setProperty('--scale', c.scale);
    const live = new Set();
    let before = this.ghost;
    for (const f of c.panels) {
      live.add(f.spot.id);
      const p = this.panels.get(f.spot.id) ?? this.add(f.spot.id);
      Object.assign(p.el.style, { left: `${f.spot.x}px`, top: `${f.spot.y}px`, width: `${f.spot.w}px`, height: `${f.spot.h}px` });
      p.body.style.height = `${c.lane}px`;
      p.body.classList.toggle('focused', f.focused);
      p.body.classList.toggle('note', f.note);
      p.body.dataset.kind = f.kind;
      if (f.focused) this.focus = f.spot.id;
      const json = JSON.stringify([{ ...f, spot: 0, focused: 0 }, c.map]);
      if (p.json !== json) { p.json = json; this.head(p, f, c.map); }
      // In reading order for the keyboard and for those who hear the page.
      if (before.nextSibling !== p.el) this.move(p.el, before.nextSibling);
      before = p.el;
    }
    for (const [id, p] of this.panels) if (!live.has(id)) { p.el.remove(); this.panels.delete(id); }
    this.links.replaceChildren(...c.links.map((l) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', l.d);
      if (l.on) path.classList.add('on');
      return path;
    }));
    this.links.setAttribute('width', c.w);
    this.links.setAttribute('height', c.h);
    this.follow();
    this.ghost.hidden = !c.ghost;
    if (c.ghost) Object.assign(this.ghost.style, { left: `${c.ghost.x}px`, top: `${c.ghost.y}px`, width: `${c.ghost.w}px`, height: `${c.ghost.h}px` });
    if (c.moves !== this.moves) {
      this.moves = c.moves;
      const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || c.map;
      this.goal = calm ? undefined : { x: c.x, y: c.y, until: performance.now() + GLIDE };
      root.scrollTo({ left: c.x, top: c.y, behavior: calm ? 'instant' : 'smooth' });
      this.said = { x: c.x, y: c.y };
    }
  }

  /** The keys that scroll go to the panel in focus, unless something is being typed or pressed in another place. */
  follow() {
    const at = document.activeElement;
    const own = this.panels.get(this.focus);
    if (!own || own.body.contains(at) || /^(INPUT|TEXTAREA)$/.test(at?.tagName ?? '')) return;
    if (at === document.body || this.root.contains(at)) own.scroller.focus({ preventScroll: true });
  }

  /** Moving an element loses its scroll position and focus, unless the browser can do it whole. */
  move(e, before) {
    if (e.isConnected && this.plane.moveBefore) { this.plane.moveBefore(e, before); return; }
    const scroller = e.querySelector('.scroller');
    const top = scroller.scrollTop;
    this.plane.insertBefore(e, before);
    scroller.scrollTop = top;
  }

  add(id) {
    const e = el('div', 'span');
    const body = el('section', 'panel');
    body.dataset.panel = id;
    const head = el('header', 'head');
    const scroller = el('div', 'scroller');
    scroller.tabIndex = 0;
    body.append(head, scroller);
    e.append(body);
    const p = { el: e, body, head, scroller, blocks: new Blocks(scroller, this.make), json: '' };
    this.panels.set(id, p);
    return p;
  }

  head(p, f, map) {
    p.body.ariaLabel = `${f.kind}: ${f.kind === 'file' ? f.detail : ''}${f.title}`;
    p.scroller.ariaLabel = `${f.title}, its content`;
    const name = el('span', 'name');
    if (f.kind === 'file' && f.detail) name.append(el('span', 'dir', f.detail));
    name.append(el('b', '', f.title));
    name.title = f.kind === 'file' ? `${f.detail}${f.title}` : f.title;
    const parts = [];
    if (f.kind !== 'file') parts.push(el('span', 'tag kind', f.kind));
    parts.push(name);
    if (f.kind !== 'file' && f.detail) parts.push(el('span', 'tag', f.detail));
    if (f.from) parts.push(this.button(f.from, 'link from'));
    parts.push(el('span', 'grow'));
    if (f.added != null) parts.push(el('span', 'plus', `+${f.added}`), el('span', 'minus', `−${f.removed}`));
    parts.push(...f.actions.map((a) => this.button(a, a.label.length < 3 ? 'act sign' : 'act small')));
    p.head.replaceChildren(...parts);
    p.card?.remove();
    p.card = undefined;
    p.scroller.inert = map;
    if (!map) return;
    // On the map a panel is a card: pressed, it is gone back to.
    const card = el('div', 'card-of');
    const go = this.button({ label: f.title, message: { type: 'zoom', panel: f.spot.id }, title: `Go to ${f.title}` }, 'card-name');
    const close = this.button({ ...f.actions.at(-1) }, 'card-close');
    close.ariaLabel = `Close ${f.title}`;
    close.onmouseenter = () => this.doom(f.spot.id);
    close.onmouseleave = () => this.doom(0);
    card.onclick = () => this.tell({ type: 'zoom', panel: f.spot.id });
    card.append(go, close);
    p.body.append(card);
    p.card = card;
  }
  /** Marks what a close button would take. */
  doom(id) { for (const [other, p] of this.panels) p.body.classList.toggle('doomed', other === id); }
}
