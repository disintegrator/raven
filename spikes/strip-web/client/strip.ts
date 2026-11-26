// M0 spike (a): a Niri-style strip of fixed-width panes, each a read-only CodeMirror 6 editor.
// Plain DOM on purpose: in the plugin, `mountStrip` is what client/web.ts calls with the DOM
// node of one React Native View. It owns the strip, keys, hover cards and editor lifetimes.
import { Text, type StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { C, createEditor, lineTopEffectForDoc, MONO, NAV_NAMES } from "./code";

export type FileKey = "certificate.go" | "gateway.go" | "statestore.go";
export type StripFiles = Record<FileKey, string>;
const DIR = "server/internal/tailnetgateway/";

type NavName = (typeof NAV_NAMES)[number];
const TARGETS: Record<NavName, { file: FileKey; line: number }> = {
  decide: { file: "certificate.go", line: 188 },
  apply: { file: "certificate.go", line: 207 },
  failed: { file: "certificate.go", line: 252 },
  ClaimCertificateIssuance: { file: "statestore.go", line: 309 },
  Registered: { file: "statestore.go", line: 243 },
};

export interface StripOptions {
  /** Panes per strip width: a number, or "auto" (1 under 700 px, 3 from 2400 px, else 2). */
  cols?: number | "auto";
  /** Destroy editors of panes further than `lazyMargin` strip widths from the view. */
  lazy?: boolean;
  lazyMargin?: number;
  /** "body": fixed card on <body> (never clipped). "pane": absolute inside the pane (clipped). */
  cardMode?: "body" | "pane";
  hoverMs?: number;
  wrap?: boolean;
  /** false reproduces the bug: CodeMirror scrolls the strip itself. */
  contain?: boolean;
  /**
   * "mandatory" / "proximity": CSS scroll snap. "none": no snapping. "js": no CSS snapping;
   * after any user scroll ends, glide to a pane edge in the direction of travel.
   */
  snap?: "mandatory" | "proximity" | "none" | "js";
}

const css = `
.strip-app { display: flex; flex-direction: column; height: 100%; min-height: 0; background: ${C.bg}; color: ${C.fg};
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.strip-app .bar { display: flex; align-items: center; gap: 10px; padding: 6px 10px; min-height: 36px;
  border-bottom: 1px solid ${C.border}; flex: none; flex-wrap: wrap; }
.strip-app .bar .title { font-weight: 600; white-space: nowrap; }
.strip-app .muted { color: ${C.muted}; }
.strip-app .trail { display: flex; align-items: center; gap: 4px; flex: 1 1 200px; min-width: 0; overflow-x: auto;
  scrollbar-width: none; }
.strip-app .trail button { flex: none; font: 12px ${MONO}; color: ${C.muted}; background: transparent;
  border: 1px solid ${C.border}; border-radius: 999px; padding: 2px 8px; cursor: pointer; }
.strip-app .trail button.visible { color: ${C.fg}; border-color: #3a4441; }
.strip-app .trail button.active { color: ${C.accent}; border-color: ${C.accent}; }
.strip-app .trail .sep { color: ${C.border}; }
.strip-app .bar label { display: flex; gap: 4px; align-items: center; color: ${C.muted}; white-space: nowrap; }
.strip-app .bar input { accent-color: ${C.accent}; }
.strip-app .strip { position: relative; flex: 1 1 auto; min-height: 0; display: flex;
  overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain; scrollbar-width: thin; scrollbar-color: #3a4441 transparent; }
.strip-app .strip:focus { outline: none; }
.strip-app .pane { --w: calc(100% / var(--cols, 2)); flex: 0 0 var(--w); width: var(--w); max-width: var(--w);
  box-sizing: border-box; min-width: 0; scroll-snap-align: start; display: flex; flex-direction: column;
  border-right: 1px solid ${C.border}; position: relative; overflow: hidden; background: ${C.bg}; }
.strip-app .pane-head { flex: none; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 6px 0 12px;
  border-bottom: 1px solid ${C.border}; white-space: nowrap; overflow: hidden; }
.strip-app .pane.is-active .pane-head { box-shadow: inset 0 2px 0 ${C.accent}; }
.strip-app .pane-head .kind { font-size: 11px; color: ${C.muted}; border: 1px solid ${C.border}; border-radius: 4px; padding: 0 5px; }
.strip-app .pane-head .name { font: 600 12.5px ${MONO}; overflow: hidden; text-overflow: ellipsis; }
.strip-app .pane-head .from { color: ${C.muted}; font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
.strip-app .pane-head .live { margin-left: auto; font-size: 11px; color: ${C.muted}; }
.strip-app .pane-head .close { flex: none; width: 24px; height: 24px; color: ${C.muted}; background: transparent;
  border: 0; border-radius: 4px; cursor: pointer; font-size: 16px; line-height: 1; }
.strip-app .pane-head .close:hover { color: ${C.fg}; background: ${C.raised}; }
.strip-app .pane-body { flex: 1 1 auto; min-height: 0; position: relative; }
.strip-app .pane-body > .cm-editor { height: 100%; }
.strip-app .parked { height: 100%; display: flex; align-items: center; justify-content: center; color: ${C.muted};
  font: 12px ${MONO}; }
.strip-hover-card { position: fixed; z-index: 2147483000; box-sizing: border-box; max-width: min(560px, calc(100vw - 16px));
  padding: 10px 12px; background: ${C.raised}; color: ${C.fg}; border: 1px solid #333b39; border-radius: 8px;
  box-shadow: 0 10px 30px rgba(0,0,0,.55); font: 12.5px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.strip-hover-card.in-pane { position: absolute; width: 520px; max-width: none; }
.strip-hover-card .sig { font: 12.5px/1.45 ${MONO}; white-space: pre-wrap; word-break: break-word; }
.strip-hover-card .doc { margin-top: 6px; color: ${C.muted}; }
.strip-hover-card .where { margin-top: 8px; font: 11.5px ${MONO}; color: ${C.accent}; }
`;

let styleUsers = 0;
let styleEl: HTMLStyleElement | null = null;

interface PaneSpec {
  file: FileKey;
  line: number;
  kind: "place" | "file" | "func";
  name: string;
  from?: string;
  commentLine?: number;
  highlight?: boolean;
}

interface Pane {
  id: number;
  spec: PaneSpec;
  el: HTMLElement;
  body: HTMLElement;
  liveTag: HTMLElement;
  trailButton?: HTMLButtonElement;
  view: EditorView | null;
  snapshot: StateEffect<unknown> | null;
}

export interface InsertTiming {
  name: string;
  clickToDomMs: number;
  editorCreateMs: number;
  clickToFirstFrameMs: number;
  clickToScrollEndMs: number | null;
  scrolled: boolean;
}

export function mountStrip(root: HTMLElement, sources: StripFiles, options: StripOptions = {}) {
  const cols = options.cols ?? 2;
  const wrap = options.wrap ?? false;
  const contain = options.contain ?? true;
  const cardMode = options.cardMode ?? "body";
  const hoverMs = options.hoverMs ?? 300;
  let lazy = options.lazy ?? false;
  let lazyMargin = options.lazyMargin ?? 0.5;
  const cleanups: (() => void)[] = [];

  // One immutable Text per file, shared by every pane that shows it.
  const files = {} as Record<FileKey, Text>;
  for (const key of Object.keys(sources) as FileKey[]) {
    files[key] = Text.of(sources[key].replace(/\n$/, "").split("\n"));
  }

  /** Signature and doc comment read from the source: stands in for an LSP hover. */
  function hoverText(name: NavName) {
    const { file, line } = TARGETS[name];
    const doc = files[file];
    const sig = doc.line(line).text.replace(/\s*\{\s*$/, "");
    const notes: string[] = [];
    for (let n = line - 1; n > 0; n--) {
      const text = doc.line(n).text;
      if (!text.startsWith("//")) break;
      notes.unshift(text.replace(/^\/\/\s?/, ""));
    }
    return { sig, doc: notes.join(" "), where: `${file}:${line}` };
  }

  const metrics = {
    editorCreates: [] as { file: FileKey; ms: number }[],
    inserts: [] as InsertTiming[],
    parks: 0,
    revives: 0,
  };

  let nextId = 1;
  const panes: Pane[] = [];
  let active: Pane | null = null;

  // Styles are injected from JS: a Paseo plugin bundle cannot import CSS.
  if (styleUsers++ === 0) {
    styleEl = document.createElement("style");
    styleEl.textContent = css;
    document.head.append(styleEl);
  }
  cleanups.push(() => {
    if (--styleUsers === 0) styleEl?.remove();
  });

  const app = document.createElement("div");
  app.className = "strip-app";
  const bar = document.createElement("header");
  bar.className = "bar";
  const title = document.createElement("span");
  title.className = "title";
  title.textContent = "Strip spike";
  const trail = document.createElement("nav");
  trail.className = "trail";
  trail.setAttribute("aria-label", "Trail");
  const lazyLabel = document.createElement("label");
  const lazyBox = document.createElement("input");
  lazyBox.type = "checkbox";
  lazyBox.checked = lazy;
  lazyLabel.append(lazyBox, "lazy editors");
  const stats = document.createElement("span");
  stats.className = "muted";
  const keysHint = document.createElement("span");
  keysHint.className = "muted";
  keysHint.textContent = "h / l panes · Esc first · Ctrl+F find";
  bar.append(title, trail, lazyLabel, stats, keysHint);

  const strip = document.createElement("main");
  strip.className = "strip";
  strip.tabIndex = -1;
  if (options.snap === "proximity") strip.style.scrollSnapType = "x proximity";
  if (options.snap === "none" || options.snap === "js") strip.style.scrollSnapType = "none";
  app.append(bar, strip);
  root.append(app);
  cleanups.push(() => app.remove());

  function colsFor(width: number) {
    if (cols !== "auto") return Math.max(1, cols);
    if (width < 700) return 1;
    if (width >= 2400) return 3;
    return 2;
  }
  function applyCols() {
    strip.style.setProperty("--cols", String(colsFor(strip.clientWidth || root.clientWidth)));
  }
  applyCols();
  // The panel can be resized without a window resize (split panes), so observe the strip.
  const resizeObserver = new ResizeObserver(() => {
    applyCols();
    scheduleUpdate();
  });
  resizeObserver.observe(strip);
  cleanups.push(() => resizeObserver.disconnect());

  function makePane(spec: PaneSpec): Pane {
    const id = nextId++;
    const el = document.createElement("section");
    el.className = "pane";
    el.dataset.paneId = String(id);
    el.dataset.file = spec.file;
    const head = document.createElement("header");
    head.className = "pane-head";
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = spec.kind;
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = spec.name;
    name.title = DIR + spec.file;
    head.append(kind, name);
    if (spec.from) {
      const from = document.createElement("span");
      from.className = "from";
      from.textContent = `from ${spec.from}`;
      head.append(from);
    }
    const liveTag = document.createElement("span");
    liveTag.className = "live";
    const close = document.createElement("button");
    close.className = "close";
    close.type = "button";
    close.setAttribute("aria-label", `Close ${spec.name}`);
    close.textContent = "×";
    head.append(liveTag, close);
    const body = document.createElement("div");
    body.className = "pane-body";
    el.append(head, body);
    const pane: Pane = { id, spec, el, body, liveTag, view: null, snapshot: null };
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      closePane(pane);
    });
    el.addEventListener("pointerdown", () => setActive(pane, false));
    return pane;
  }

  function mount(pane: Pane) {
    if (pane.view) return;
    const t0 = performance.now();
    pane.body.replaceChildren();
    pane.view = createEditor({
      doc: files[pane.spec.file],
      parent: pane.body,
      wrap,
      contain,
      highlightLine: pane.spec.highlight ? pane.spec.line : undefined,
      commentLine: pane.spec.commentLine,
      scrollTo: pane.snapshot ?? lineTopEffectForDoc(files[pane.spec.file], pane.spec.line),
    });
    if (pane.snapshot) metrics.revives++;
    pane.snapshot = null;
    metrics.editorCreates.push({ file: pane.spec.file, ms: performance.now() - t0 });
    pane.el.classList.remove("is-parked");
    pane.liveTag.textContent = "";
  }

  function park(pane: Pane) {
    if (!pane.view || pane === active) return;
    pane.snapshot = pane.view.scrollSnapshot();
    pane.view.destroy();
    pane.view = null;
    const holder = document.createElement("div");
    holder.className = "parked";
    holder.textContent = `${pane.spec.name} · editor parked`;
    pane.body.replaceChildren(holder);
    pane.el.classList.add("is-parked");
    pane.liveTag.textContent = "parked";
    metrics.parks++;
  }

  function paneRange(pane: Pane) {
    return { left: pane.el.offsetLeft, right: pane.el.offsetLeft + pane.el.offsetWidth };
  }

  /** Keeps editors alive only for panes within `lazyMargin` strip widths of the view. */
  function updateLiveness() {
    const viewLeft = strip.scrollLeft;
    const viewRight = viewLeft + strip.clientWidth;
    const margin = strip.clientWidth * lazyMargin;
    for (const pane of panes) {
      const { left, right } = paneRange(pane);
      const near = right > viewLeft - margin && left < viewRight + margin;
      if (!lazy || near || pane === active) mount(pane);
      else park(pane);
    }
  }

  function updateTrail() {
    const viewLeft = strip.scrollLeft;
    const viewRight = viewLeft + strip.clientWidth;
    for (const pane of panes) {
      const { left, right } = paneRange(pane);
      const visible = Math.min(right, viewRight) - Math.max(left, viewLeft) > (right - left) / 2;
      pane.trailButton?.classList.toggle("visible", visible);
      pane.trailButton?.classList.toggle("active", pane === active);
    }
    const live = panes.filter((p) => p.view).length;
    stats.textContent = `${panes.length} panes · ${live} live`;
  }

  function rebuildTrail() {
    trail.replaceChildren();
    panes.forEach((pane, index) => {
      if (index > 0) {
        const sep = document.createElement("span");
        sep.className = "sep";
        sep.textContent = "›";
        trail.append(sep);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = pane.spec.name;
      button.addEventListener("click", () => focusPane(pane, "smooth"));
      pane.trailButton = button;
      trail.append(button);
    });
    updateTrail();
  }

  let frame = 0;
  function scheduleUpdate() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      updateLiveness();
      updateTrail();
    });
  }
  cleanups.push(() => cancelAnimationFrame(frame));
  strip.addEventListener("scroll", () => {
    hideCard();
    scheduleUpdate();
  });

  // JS snapping. CSS snapping pulls every wheel notch and small swipe back to the current
  // pane in Chrome (test/results/wheel-ticks.json), so wheel input could never advance.
  // Here native scrolling runs unsnapped; when it ends, glide to a pane's left edge: the next
  // one in the direction of travel for short moves (one pane per notch), the nearest otherwise.
  if (options.snap === "js") {
    let rest = strip.scrollLeft;
    let lastWheel = 0;
    let timer = 0;
    // scrollend can fire between the events of one swipe; wait until wheel input is idle.
    strip.addEventListener("wheel", () => (lastWheel = performance.now()), { passive: true });
    cleanups.push(() => clearTimeout(timer));
    const snapNow = () => {
      const idle = performance.now() - lastWheel;
      if (idle < 160) {
        clearTimeout(timer);
        timer = window.setTimeout(snapNow, 160 - idle);
        return;
      }
      const pos = strip.scrollLeft;
      const max = strip.scrollWidth - strip.clientWidth;
      const edges = [...new Set(panes.map((p) => Math.min(p.el.offsetLeft, max)))].sort((a, b) => a - b);
      const travel = pos - rest;
      const width = active?.el.offsetWidth ?? strip.clientWidth / 2;
      let target = edges.reduce((best, e) => (Math.abs(e - pos) < Math.abs(best - pos) ? e : best), edges[0] ?? 0);
      if (Math.abs(travel) > 8 && Math.abs(travel) < width / 2) {
        target = travel > 0 ? (edges.find((e) => e >= pos - 1) ?? max) : ([...edges].reverse().find((e) => e <= pos + 1) ?? 0);
      }
      if (Math.abs(target - pos) > 1) strip.scrollTo({ left: target, behavior: "smooth" });
      else rest = pos;
    };
    strip.addEventListener("scrollend", snapNow);
  }

  /** Scrolls the least distance that makes the pane fully visible. Never changes a width. */
  function reveal(pane: Pane, behavior: ScrollBehavior): boolean {
    const { left, right } = paneRange(pane);
    const viewLeft = strip.scrollLeft;
    const width = strip.clientWidth;
    let target = viewLeft;
    if (left < viewLeft) target = left;
    else if (right > viewLeft + width + 1) target = right - width;
    if (Math.abs(target - viewLeft) < 1) return false;
    strip.scrollTo({ left: target, behavior });
    return true;
  }

  function setActive(pane: Pane, focusEditor: boolean) {
    if (active !== pane) {
      active?.el.classList.remove("is-active");
      active = pane;
      pane.el.classList.add("is-active");
      updateTrail();
    }
    if (focusEditor) {
      mount(pane);
      pane.view?.focus(); // CodeMirror focuses with preventScroll, so the strip does not jump.
    }
  }

  function focusPane(pane: Pane, behavior: ScrollBehavior) {
    setActive(pane, true);
    reveal(pane, behavior);
    scheduleUpdate();
  }

  function insertPane(spec: PaneSpec, after: Pane | null): Pane {
    const pane = makePane(spec);
    const index = after ? panes.indexOf(after) + 1 : panes.length;
    const before = panes[index];
    if (before) strip.insertBefore(pane.el, before.el);
    else strip.append(pane.el);
    panes.splice(index, 0, pane);
    mount(pane);
    rebuildTrail();
    return pane;
  }

  function closePane(pane: Pane) {
    const index = panes.indexOf(pane);
    if (index < 0) return;
    pane.view?.destroy();
    pane.view = null;
    pane.el.remove();
    panes.splice(index, 1);
    if (active === pane) {
      active = null;
      const next = panes[index - 1] ?? panes[index];
      if (next) setActive(next, true);
    }
    rebuildTrail();
    scheduleUpdate();
  }

  /** Opens `name` in a new pane directly right of `origin`, then slides the strip to show it. */
  function openTarget(name: NavName, origin: Pane, clickTime: number): Pane {
    const target = TARGETS[name];
    const originLine = origin.view
      ? origin.view.state.doc.lineAt(origin.view.state.selection.main.head).number
      : origin.spec.line;
    const pane = insertPane(
      {
        file: target.file,
        line: target.line,
        kind: "func",
        name: `${name} · ${target.file}:${target.line}`,
        from: `${origin.spec.file}:${originLine}`,
        highlight: true,
      },
      origin,
    );
    const domDone = performance.now();
    const create = metrics.editorCreates[metrics.editorCreates.length - 1]?.ms ?? 0;
    setActive(pane, true);
    const record: InsertTiming = {
      name,
      clickToDomMs: domDone - clickTime,
      editorCreateMs: create,
      clickToFirstFrameMs: 0,
      clickToScrollEndMs: null,
      scrolled: false,
    };
    metrics.inserts.push(record);
    requestAnimationFrame(() => {
      record.clickToFirstFrameMs = performance.now() - clickTime;
    });
    const scrolled = reveal(pane, "smooth");
    record.scrolled = scrolled;
    if (scrolled) {
      strip.addEventListener(
        "scrollend",
        () => {
          record.clickToScrollEndMs = performance.now() - clickTime;
        },
        { once: true },
      );
    } else {
      record.clickToScrollEndMs = 0;
    }
    scheduleUpdate();
    return pane;
  }

  function paneOf(node: EventTarget | null): Pane | undefined {
    const el = node instanceof Element ? node.closest<HTMLElement>(".pane") : null;
    return el ? panes.find((p) => p.el === el) : undefined;
  }

  strip.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLElement>(".cm-nav-link") : null;
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const selection = getSelection();
    if (selection && !selection.isCollapsed) return; // the user is selecting text, not navigating
    const origin = paneOf(link);
    const name = link.dataset.sym as NavName | undefined;
    if (!origin || !name || !(name in TARGETS)) return;
    hideCard();
    // event.timeStamp shares performance.now()'s time origin.
    openTarget(name, origin, event.timeStamp);
  });

  // Keys: one listener on the panel root, bubbling phase, after CodeMirror had its turn.
  function isTypingTarget(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) return false;
    if (target.closest(".cm-panel, .cm-comment-box")) return true;
    return (
      target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
    );
  }

  app.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (isTypingTarget(event.target)) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const current = active ?? panes[0];
    if (!current) return;
    if (plain && (event.key === "h" || event.key === "l")) {
      const index = panes.indexOf(current) + (event.key === "l" ? 1 : -1);
      const next = panes[index];
      event.preventDefault();
      if (next) focusPane(next, "smooth");
      return;
    }
    if (plain && event.key === "Escape") {
      event.preventDefault();
      hideCard();
      const first = panes[0];
      if (first) setActive(first, true);
      strip.scrollTo({ left: 0, behavior: "smooth" });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "f") {
      // Reached only when focus is outside an editor (an editor handles Mod-f itself).
      event.preventDefault();
      mount(current);
      if (current.view) openSearchPanel(current.view);
    }
  });

  // Hover card: plain DOM, appended to <body> with position: fixed so no pane or strip clips it.
  let hoverTimer = 0;
  let hideTimer = 0;
  let hoverLink: HTMLElement | null = null;
  let card: HTMLElement | null = null;

  function hideCard() {
    clearTimeout(hoverTimer);
    clearTimeout(hideTimer);
    card?.remove();
    card = null;
  }
  cleanups.push(hideCard);

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hideCard, 150);
  }

  function showCard(link: HTMLElement) {
    const name = link.dataset.sym as NavName;
    if (!(name in TARGETS)) return;
    const info = hoverText(name);
    hideCard();
    const node = document.createElement("div");
    node.className = "strip-hover-card";
    node.setAttribute("role", "tooltip");
    const sig = document.createElement("div");
    sig.className = "sig";
    sig.textContent = info.sig;
    const doc = document.createElement("div");
    doc.className = "doc";
    doc.textContent = info.doc || "No doc comment.";
    const where = document.createElement("div");
    where.className = "where";
    where.textContent = `${info.where} · click to open in a new pane`;
    node.append(sig, doc, where);
    node.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    node.addEventListener("mouseleave", scheduleHide);
    const rect = link.getBoundingClientRect();
    const paneEl = link.closest<HTMLElement>(".pane");
    if (cardMode === "pane" && paneEl) {
      // Comparison mode: inside the pane, placed like a naive tooltip, no clamping.
      node.classList.add("in-pane");
      paneEl.append(node);
      const base = paneEl.getBoundingClientRect();
      node.style.left = `${rect.left - base.left}px`;
      node.style.top = `${rect.bottom - base.top + 6}px`;
    } else {
      document.body.append(node);
      const box = node.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left, innerWidth - box.width - 8));
      let top = rect.bottom + 6;
      if (top + box.height > innerHeight - 8) top = Math.max(8, rect.top - box.height - 6);
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    }
    node.dataset.sym = name;
    card = node;
  }

  strip.addEventListener("mouseover", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLElement>(".cm-nav-link") : null;
    if (link === hoverLink) return;
    clearTimeout(hoverTimer);
    hoverLink = link;
    if (!link) {
      scheduleHide();
      return;
    }
    clearTimeout(hideTimer);
    hoverTimer = window.setTimeout(() => {
      if (hoverLink === link && link.isConnected) showCard(link);
    }, hoverMs);
  });
  strip.addEventListener("mouseleave", () => {
    clearTimeout(hoverTimer);
    hoverLink = null;
    scheduleHide();
  });

  lazyBox.addEventListener("change", () => {
    lazy = lazyBox.checked;
    scheduleUpdate();
  });

  const place = insertPane(
    { file: "certificate.go", line: 176, kind: "place", name: "certificate.go", commentLine: 188 },
    null,
  );
  insertPane({ file: "gateway.go", line: 1, kind: "file", name: "gateway.go" }, place);
  setActive(place, true);
  scheduleUpdate();

  /** Test hooks used by test/measure.mjs. */
  const api = {
    metrics,
    panes: () =>
      panes.map((p) => ({
        id: p.id,
        name: p.spec.name,
        file: p.spec.file,
        live: !!p.view,
        active: p === active,
        left: p.el.offsetLeft,
        width: p.el.getBoundingClientRect().width,
      })),
    strip: () => ({ scrollLeft: strip.scrollLeft, clientWidth: strip.clientWidth, scrollWidth: strip.scrollWidth }),
    activeIndex: () => (active ? panes.indexOf(active) : -1),
    open: (name: NavName, afterIndex: number) => {
      const origin = panes[afterIndex];
      if (!origin) throw new Error(`no pane ${afterIndex}`);
      return openTarget(name, origin, performance.now()).id;
    },
    setLazy: (on: boolean, margin?: number) => {
      lazy = on;
      lazyBox.checked = on;
      if (margin !== undefined) lazyMargin = margin;
      updateLiveness();
      updateTrail();
      return panes.filter((p) => p.view).length;
    },
    liveCount: () => panes.filter((p) => p.view).length,
    docLength: (index: number) => panes[index]?.view?.state.doc.length ?? null,
    firstVisibleLineOf: (index: number) => {
      const view = panes[index]?.view;
      if (!view) return null;
      const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
      return view.state.doc.lineAt(block.from).number;
    },
  };

  return {
    api,
    destroy() {
      for (const pane of panes) pane.view?.destroy();
      panes.length = 0;
      for (const cleanup of cleanups.reverse()) cleanup();
    },
  };
}
