// CodeMirror 6 setup for one read-only pane: Go highlighting, dark theme, clickable names,
// a target-range marker and one block comment widget. Everything is styled from JS
// (EditorView.theme / style-mod), because a Paseo plugin bundle cannot import CSS.
import { EditorState, StateField, Text, type Extension, type StateEffect } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { go } from "@codemirror/lang-go";
import { search, searchKeymap } from "@codemirror/search";
import { defaultKeymap } from "@codemirror/commands";
import { tags as t } from "@lezer/highlight";

export const C = {
  bg: "#181B1A",
  fg: "#fafafa",
  muted: "#A1A5A4",
  border: "#252B2A",
  accent: "#7ccba0",
  raised: "#1F2321",
};

export const MONO =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "JetBrains Mono", "DejaVu Sans Mono", "Liberation Mono", monospace';

/** Names that open a pane. The hard-coded map stands in for the language server. */
export const NAV_NAMES = ["decide", "apply", "failed", "ClaimCertificateIssuance", "Registered"] as const;
const NAV_RE = new RegExp(`\\b(${NAV_NAMES.join("|")})\\b`, "g");

const goHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword], color: "#c4a7e7" },
  { tag: [t.function(t.variableName), t.function(t.definition(t.variableName))], color: "#8fb8ff" },
  { tag: [t.typeName, t.standard(t.typeName)], color: "#7fd1c7" },
  { tag: [t.string, t.special(t.string), t.character], color: "#e6c07b" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#f2a37b" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: C.muted, fontStyle: "italic" },
  { tag: [t.propertyName], color: "#d7dcda" },
  { tag: [t.operator, t.punctuation, t.bracket], color: "#c9cfcd" },
]);

const theme = EditorView.theme(
  {
    "&": { height: "100%", color: C.fg, backgroundColor: C.bg, fontSize: "13px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: MONO, lineHeight: "1.55" },
    ".cm-content": { caretColor: C.accent, padding: "6px 0 40vh" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: C.accent },
    ".cm-gutters": { backgroundColor: C.bg, color: C.muted, borderRight: `1px solid ${C.border}` },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 14px" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: C.fg },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
      { backgroundColor: "#7ccba03a" },
    ".cm-searchMatch": { backgroundColor: "#7ccba030", outline: "1px solid #7ccba070" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#7ccba070" },
    ".cm-panels": { backgroundColor: C.raised, color: C.fg },
    ".cm-panels.cm-panels-top": { borderBottom: `1px solid ${C.border}` },
    ".cm-panel.cm-search": { fontFamily: "inherit", padding: "6px 8px" },
    ".cm-panel.cm-search input, .cm-panel.cm-search button": {
      color: C.fg,
      backgroundColor: C.bg,
      border: `1px solid ${C.border}`,
      borderRadius: "4px",
      backgroundImage: "none",
    },
    ".cm-panel.cm-search input[type=checkbox]": { accentColor: C.accent },
    ".cm-panel.cm-search [name=close]": { color: C.muted },
    ".cm-textfield:focus": { outline: `1px solid ${C.accent}` },
    ".cm-nav-link": {
      textDecoration: `underline dotted ${C.accent}`,
      textUnderlineOffset: "3px",
      cursor: "pointer",
    },
    ".cm-nav-link:hover, .cm-nav-link:hover *": { color: `${C.accent} !important` },
    ".cm-target-line": { backgroundColor: "#7ccba012", boxShadow: `inset 2px 0 0 ${C.accent}` },
    // Block widgets must not use vertical margins: CodeMirror measures the widget's border box,
    // so margins shift every gutter number below it. Space it with the wrapper's padding.
    ".cm-comment-wrap": { padding: "6px 16px 10px 8px" },
    ".cm-comment-box": {
      maxWidth: "560px",
      padding: "10px 12px",
      border: `1px solid ${C.border}`,
      borderLeft: `2px solid ${C.accent}`,
      borderRadius: "6px",
      backgroundColor: C.raised,
      fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
      fontSize: "12.5px",
      whiteSpace: "normal",
    },
    ".cm-comment-head": { color: C.muted, marginBottom: "6px" },
    ".cm-comment-box textarea": {
      display: "block",
      boxSizing: "border-box",
      width: "100%",
      minHeight: "54px",
      resize: "vertical",
      color: C.fg,
      backgroundColor: C.bg,
      border: `1px solid ${C.border}`,
      borderRadius: "4px",
      padding: "6px 8px",
      font: "inherit",
    },
    ".cm-comment-box textarea:focus": { outline: `1px solid ${C.accent}` },
    ".cm-comment-actions": { display: "flex", gap: "8px", marginTop: "8px", justifyContent: "flex-end" },
    ".cm-comment-actions button": {
      color: C.fg,
      backgroundColor: C.bg,
      border: `1px solid ${C.border}`,
      borderRadius: "4px",
      padding: "3px 10px",
      font: "inherit",
      cursor: "pointer",
    },
    ".cm-comment-actions button.primary": { backgroundColor: C.accent, color: C.bg, borderColor: C.accent },
  },
  { dark: true },
);

const navMatcher = new MatchDecorator({
  regexp: NAV_RE,
  decoration: (m) => Decoration.mark({ class: "cm-nav-link", attributes: { "data-sym": m[1]! } }),
});

const navLinks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = navMatcher.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = navMatcher.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

/** Plain-DOM draft comment, shown as a block widget under one line. */
class CommentWidget extends WidgetType {
  constructor(readonly line: number) {
    super();
  }
  override eq(other: CommentWidget) {
    return other.line === this.line;
  }
  toDOM() {
    return el(
      "div",
      { class: "cm-comment-wrap" },
      el(
        "div",
        { class: "cm-comment-box", "data-comment-line": String(this.line) },
        el("div", { class: "cm-comment-head" }, `Draft comment on line ${this.line}`),
        el("textarea", { rows: "2", placeholder: "Is actionNone right when retryAt is in the past?" }),
        el(
          "div",
          { class: "cm-comment-actions" },
          el("button", { type: "button" }, "Cancel"),
          el("button", { type: "button", class: "primary" }, "Comment"),
        ),
      ),
    );
  }
  override get estimatedHeight() {
    return 120;
  }
  // Default (true) keeps CodeMirror out of the textarea's events. Stated for clarity.
  override ignoreEvent() {
    return true;
  }
}

function commentField(line: number) {
  return StateField.define<DecorationSet>({
    create(state) {
      const at = state.doc.line(Math.min(line, state.doc.lines)).to;
      return Decoration.set([Decoration.widget({ widget: new CommentWidget(line), block: true, side: 1 }).range(at)]);
    },
    update(value, tr) {
      return value.map(tr.changes);
    },
    provide: (field) => EditorView.decorations.from(field),
  });
}

/** Marks a Go declaration from its first line to the first closing brace in column 0. */
function targetRange(doc: Text, line: number): DecorationSet {
  const marks = [];
  const mark = Decoration.line({ class: "cm-target-line" });
  for (let n = line; n <= doc.lines; n++) {
    const ln = doc.line(n);
    marks.push(mark.range(ln.from));
    if (n > line && ln.text === "}") break;
  }
  return Decoration.set(marks);
}

/**
 * CodeMirror's default scrollIntoView walks up every scrollable ancestor (it stops only at a
 * fixed or sticky element), so placing a line in a new, still off-screen pane also scrolls the
 * strip, cancels the strip's smooth scroll and lets snapping pull it back. This handler keeps
 * every editor-initiated scroll inside the editor's own scroller; only strip code moves the strip.
 */
const containScroll = EditorView.scrollHandler.of((view, range, { x, y, xMargin, yMargin }) => {
  const scroller = view.scrollDOM;
  const clip = scroller.getBoundingClientRect();
  const block = view.lineBlockAt(range.head);
  const top = view.documentTop + block.top;
  const bottom = view.documentTop + block.bottom;
  const visibleBottom = clip.top + scroller.clientHeight;
  let dy = 0;
  if (y === "start") dy = top - (clip.top + yMargin);
  else if (y === "end") dy = bottom - (visibleBottom - yMargin);
  else if (y === "center") dy = (top + bottom) / 2 - (clip.top + visibleBottom) / 2;
  else if (top < clip.top + yMargin) dy = top - (clip.top + yMargin);
  else if (bottom > visibleBottom - yMargin) dy = bottom - (visibleBottom - yMargin);
  if (dy) scroller.scrollTop += dy;
  // coordsAtPos is off limits here (handlers run in the update phase); read the DOM directly.
  const { node, offset } = view.domAtPos(range.head);
  const probe = document.createRange();
  probe.setStart(node, offset);
  probe.collapse(true);
  const coords = probe.getBoundingClientRect();
  if (coords.height > 0) {
    const gutters = view.dom.querySelector<HTMLElement>(".cm-gutters");
    const visibleLeft = clip.left + (gutters?.offsetWidth ?? 0);
    const visibleRight = clip.left + scroller.clientWidth;
    let dx = 0;
    if (x === "start" || coords.left < visibleLeft + xMargin) dx = coords.left - (visibleLeft + xMargin);
    else if (x === "end" || coords.right > visibleRight - xMargin) dx = coords.right - (visibleRight - xMargin);
    if (dx) scroller.scrollLeft += dx;
  }
  return true;
});

export interface EditorOptions {
  doc: Text;
  parent: HTMLElement;
  wrap: boolean;
  /** Keep editor scrolls inside the editor (see containScroll). */
  contain: boolean;
  highlightLine?: number;
  commentLine?: number;
  scrollTo?: StateEffect<unknown>;
}

const shared: Extension = [
  EditorState.readOnly.of(true),
  lineNumbers(),
  highlightActiveLineGutter(),
  drawSelection(),
  go(),
  syntaxHighlighting(goHighlight),
  search({ top: true }),
  // Escape belongs to the strip ("back to the first pane"); CodeMirror's default Escape
  // (simplifySelection) would swallow the first press after every find.
  keymap.of([...searchKeymap, ...defaultKeymap.filter((binding) => binding.key !== "Escape")]),
  navLinks,
  theme,
  EditorView.contentAttributes.of({ "aria-label": "Code, read-only" }),
];

export function createEditor(options: EditorOptions): EditorView {
  const extensions: Extension[] = [shared];
  if (options.contain) extensions.push(containScroll);
  if (options.wrap) extensions.push(EditorView.lineWrapping);
  if (options.highlightLine) extensions.push(EditorView.decorations.of(targetRange(options.doc, options.highlightLine)));
  if (options.commentLine) extensions.push(commentField(options.commentLine));
  return new EditorView({
    parent: options.parent,
    state: EditorState.create({ doc: options.doc, extensions }),
    scrollTo: options.scrollTo,
  });
}

export function lineTopEffectForDoc(doc: Text, line: number) {
  const at = doc.line(Math.min(Math.max(line, 1), doc.lines)).from;
  return EditorView.scrollIntoView(at, { y: "start", yMargin: 48 });
}
