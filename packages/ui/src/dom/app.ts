// The review app: header, a sideways strip of panes (outline, your place, side trips), sheets.
// Plain DOM so any web host can mount it. Host specifics come in through ReviewClient and HostTheme.
import type {
  BaseOption, Canvas, ChangedFile, Comment, CommitDetail, DecidedBy, FileBlame, FileView, HistoryEntry, Inquiry, LineHistory, NoteStop, LspServer, LspStatus, NavLoc, NavOutside, NavResult,
  PreciseAnswer, ReviewState, Rule, Segment, Totals,
} from '@raven/protocol';
import { placeLines } from '@raven/protocol/capture';
import type { AgentChoice, AnswerState, HostTheme, ReviewClient } from '../client.ts';
import { allRows, diffRows, type LineRow, type Row } from '../model/rows.ts';
import { label, Trails, type Pane, type PaneTarget } from '../model/trail.ts';
import { $, $$, base, dirOf, fill, fmt, h } from './h.ts';
import { highlightLines, type Tok } from './highlight.ts';
import { STYLE, themeVars } from './style.ts';

type Opened = Awaited<ReturnType<ReviewClient['openChange']>>;
type Mode = 'outline' | 'files';

export interface ReviewApp {
  readonly root: HTMLElement;
  setTheme(theme: HostTheme): void;
  reload(): Promise<void>;
  destroy(): void;
}

/** The widths a pane can have, in half-views: how the button for each reads, and how much of the view it is. */
const SIZES: Array<[number, string, string]> = [[1, '1/2', 'half the view'], [4 / 3, '2/3', 'two thirds of the view'], [2, '1/1', 'the whole view']];
const sameSize = (a: number, b: number) => Math.abs(a - b) < 0.01;
const STATUS_LETTER: Record<string, string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', copied: 'C', typechange: 'T' };
/** How a unit reads: tilde names (~package, ~imports, ~file) are labelled by their kind alone. */
const unitName = (s: Segment) => (s.name.startsWith('~') ? s.name.slice(1) : s.name);
const unitKind = (s: Segment) => (s.name.startsWith('~') ? '' : s.kind);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The name written before a dot at the end of some text: `bufio` in "scanner := bufio.". */
const QUALIFIER = /([A-Za-z_$][\w$]*)\s*\??\.\s*$/;
type SymbolTarget = Extract<PaneTarget, { kind: 'symbol' }>;
/** Where a symbol pane stands with the precise answer: being asked for, arrived, or not coming (note says why). */
type Asking = { state: 'asking' } | { state: 'done' } | { state: 'none'; note?: string; own?: string };
/** A language server that has not answered a lookup in this long is no longer waited for in the pane. */
const PRECISE_GIVE_UP_MS = 6 * 60_000;
const SERVER_STATE: Record<LspServer['state'], [string, string]> = {
  off: ['off', ''], idle: ['not started', ''], starting: ['starting', '.warn'], loading: ['reading the project', '.warn'],
  ready: ['ready', '.good'], missing: ['not installed', '.warn'], failed: ['stopped', '.warn'],
};
const SETTINGS_EXAMPLE = `[lsp]
memory = "16GiB"                  # all servers together
idle = "15m"                      # stop a server nobody has asked anything for this long
trust = ["~/code/my-team"]        # folders whose repositories may run their own tools

[lsp.servers.go]                  # change a built-in server
command = ["/full/path/to/gopls"]

[lsp.servers.zig]                 # add one
languages = ["zig"]
roots = ["build.zig"]
command = ["zls"]

[languages]                       # file endings the built-in table does not know
zig = [".zig", ".zon"]`;
/** "tsc", "tsc and pyright-langserver", "a, b and c". */
const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const bytes = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GiB` : `${Math.round(n / 1024 ** 2)} MiB`);

const DAY = 86_400;
const ageDays = (time: number) => (Date.now() / 1000 - time) / DAY;
/** Four steps of age for the history lane: two weeks, three months, a year, older. */
const ageClass = (time: number) => { const d = ageDays(time); return d < 14 ? 'a1' : d < 90 ? 'a2' : d < 365 ? 'a3' : 'a4'; };
function ago(time: number): string {
  const d = Math.floor(ageDays(time));
  if (d < 1) return 'today';
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  if (d < 63) return `${Math.round(d / 7)} weeks ago`;
  if (d < 365) return `${Math.round(d / 30.4)} months ago`;
  const y = Math.round(d / 365);
  return `${y} year${y === 1 ? '' : 's'} ago`;
}
const dateOf = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
/** How a commit is named in the review: its pull request, else its short sha. */
const prLabel = (c: { pr?: number; sha: string }) => (c.pr ? `#${c.pr}` : c.sha.slice(0, 7));
/** A subject for a sentence, without a conventional commit prefix: "feat(x): add y" reads "add y". */
// The outline sits at the strip's left and stays there while panes scroll beneath it. From ANCHOR_AT
// it is anchored: it takes its own column, open or folded to a rail, and the choice is remembered. On
// narrower panels it floats over the panes when open and closes once a file is picked. Either way the
// rail's width is reserved, so opening a floating outline never moves the panes.
const ANCHOR_AT = 900;
const OUTLINE_W = 280;
const RAIL_W = 40;
const OUTLINE_PREF = 'raven.outline';
// A file is shown as its diff (the changed lines, with a few around them) or whole, with the change
// marked in it. The choice is a pane's; the last one made is what a file opened later starts with,
// and the browser remembers it, as it does the outline's.
const WHOLE_PREF = 'raven.file';
// The canvas. Every pane has a gutter on its left, where the line from the pane it was opened from
// arrives. Lanes, one for each line of inquiry, are a view tall with a gap between them. A pane spans
// every lane that grows from it and stays in view on each, so the pane left of any pane is the one it
// was opened from.
const GUT = 24;
/** No pane is wider than this share of the view, so a tenth of the pane before it stays in sight. */
const PEEK = 0.1;
const LANE_GAP = 24;
/** What a side trip's close button does, on the pane and on the map. */
const CLOSE_HINT = 'Close this pane (x). Hold Shift to close the panes opened from it too (Shift+x)';
/** Where a line leaves and enters a pane: the middle of its header. */
const LINK_Y = 17;
/** The map never shows the plane larger than this, so it always reads as zoomed out. */
const MAP_MAX = 0.6;
const MAP_PAD = 20;
/** A pane's place on the plane. Its height covers every lane it spans; the pane itself is one lane tall. */
interface Box { x: number; y: number; w: number; h: number; lane: number; span: number }
const covers = (b: Box, lane: number) => lane >= b.lane && lane < b.lane + b.span;
/**
 * A changed file opened on the canvas: the root of its own tree of side trips. The file in
 * S.canvas.path is the current one, "your place"; its focused unit and find state live in S, the
 * others' are kept here.
 */
interface RootPane {
  path: string;
  el: HTMLElement;
  focusKey: string;
  find: { open: boolean; q: string; hits: number[]; at: number };
  /** Width in half-views, as for side trips. */
  width: number;
  /** Shows every line of its file, with the change marked in it, and not only the diff. */
  whole: boolean;
}
const SVG = 'http://www.w3.org/2000/svg';
function readOutlinePref(): boolean {
  try {
    return localStorage.getItem(OUTLINE_PREF) !== 'closed';
  } catch {
    return true;
  }
}
function writeOutlinePref(open: boolean) {
  try {
    localStorage.setItem(OUTLINE_PREF, open ? 'open' : 'closed');
  } catch {
    // No storage here: the choice lasts this session.
  }
}
function readWholePref(): boolean {
  try {
    return localStorage.getItem(WHOLE_PREF) === 'whole';
  } catch {
    return false;
  }
}
function writeWholePref(whole: boolean) {
  try {
    localStorage.setItem(WHOLE_PREF, whole ? 'whole' : 'diff');
  } catch {
    // No storage here: the choice lasts this session.
  }
}

/** Two texts that differ only in line endings and surrounding space. */
const same = (a: string, b: string) => a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();
const plainSubject = (s: string) => s.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '');
const isTest = (p: string) => /(_test\.go|\.(test|spec)\.[cm]?[jt]sx?|_test\.py)$/.test(p);

export function describe(d: DecidedBy): string {
  switch (d.kind) {
    case 'default': return 'Hand-written';
    case 'marker': return `File header: "${d.text}"`;
    case 'lockfile': return 'Lockfile (built-in list)';
    case 'override': return d.value === 'show' ? 'Shown for this review only' : 'Skipped for this review only';
    case 'attribute': {
      const what = d.value === 'set' ? d.attribute : d.value === 'unset' ? `-${d.attribute}` : `${d.attribute}=${d.value}`;
      const scope = { mine: 'yours, this repository', shared: 'shared', global: 'yours, every repository', review: 'this review' }[d.scope];
      return `${what} from ${d.pattern ?? '?'} in ${d.file}${d.line ? `:${d.line}` : ''} (${scope})`;
    }
  }
}

function ensureStyle(doc: Document) {
  if (doc.getElementById('raven-style')) return;
  doc.head.append(Object.assign(doc.createElement('style'), { id: 'raven-style', textContent: STYLE }));
}

export function mountReview(container: HTMLElement, client: ReviewClient, initialTheme: HostTheme): ReviewApp {
  ensureStyle(container.ownerDocument);
  // data-pmono: Paseo applies its interface font to every element under #root except [data-pmono]
  // subtrees, with a selector that outranks any class. Opting out lets the app set both fonts itself.
  const root = h('div.raven-root', { tabindex: '-1', 'data-pmono': '' });
  const setTheme = (t: HostTheme) => { for (const [k, v] of Object.entries(themeVars(t))) root.style.setProperty(k, v); };
  setTheme(initialTheme);
  root.classList.add('hist');

  // The page's state, in four parts. Only the canvas is saved: it is where the reviewer is and went,
  // and what a shared review carries. The rest is read again from the host, or belongs to this page.
  const S = {
    /** What the host gave: the change, its units and the review, and what was read of its files. */
    data: {
      summary: undefined as Opened | undefined,
      segments: [] as Segment[],
      byPath: new Map<string, Segment[]>(),
      state: { viewed: {}, comments: [], overrides: {} } as ReviewState,
      views: new Map<string, Promise<FileView>>(),
      tokens: new Map<string, Tok[][]>(),
      blames: new Map<string, Promise<FileBlame>>(),
      /** The lines of inquiry written out to explain the change: by an agent, through its host. */
      inquiries: [] as Inquiry[],
    },
    /** Where the reviewer is and went. Saved with the review (see canvasDocument). */
    canvas: {
      mode: 'outline' as Mode,
      /** The file that is "your place": the current root. */
      path: '',
      /** The unit in focus in that file. */
      focusKey: '',
      /** The pane in focus: 'home', 'out' (the outline) or a side trip's id. */
      focus: 'home',
      trails: new Trails(),
      /** The files open on the canvas, oldest first. Each is the root of a tree; path names the current one. */
      roots: [] as RootPane[],
    },
    /** How this page shows it. Never saved. */
    view: {
      scope: 'all' as 'all' | 'committed',
      /** Files that show every line for now, whatever their pane is set to: a folded run was opened in them, or find went into one. */
      expandAll: new Set<string>(),
      /** Whether a file opened from now on shows whole: the reader's last choice. */
      whole: readWholePref(),
      /** Show which commit last changed each existing line, and where removed code came from. */
      history: true,
      /** The anchored outline: open, or folded to a rail. */
      outlineOpen: readOutlinePref(),
      /** The floating outline: open over the panes until a file is picked. */
      floatOpen: false,
      /** The width the outline takes at the canvas's left. Panes line up against it. */
      inset: RAIL_W,
      /** The map: the whole canvas scaled to fit, to see every line of inquiry at once. */
      map: false,
      /** Where your place and each side trip lie on the plane at full size, from the last layout. */
      boxes: new Map<string, Box>(),
      laneHeight: 0,
      /** The lane in view: the line of inquiry the trail bar shows. */
      lane: 0,
      /** How many lanes all trees take together. */
      lanes: 1,
      find: { open: false, q: '', hits: [] as number[], at: -1 },
      /** The line of inquiry being walked: the outline shows what it says. */
      inquiry: '',
      shelfOpen: false,
      error: '',
      /** The review has been answered and its host has gone: nothing more is asked or drawn. */
      done: false,
    },
    /** What the host says about itself; asked again every few seconds. */
    host: {
      /** The language servers for this change; undefined before that or on a host without them. */
      servers: undefined as LspStatus | undefined,
      /** Where the review's answer stands, on hosts where a command can ask for it. */
      answer: undefined as AnswerState | undefined,
    },
  };
  const id = () => S.data.summary!.id;
  /** False on a copy of somebody's review: what changes the review itself is not offered there. */
  const live = !client.shared;

  // Skeleton: the header, then the canvas. The canvas scrolls both ways. The outline is pinned at its
  // left; the plane holds your place and every side trip, placed by the tree they form.
  const head = h('header.head');
  const strip = h('div.strip');
  const out = h('section.pane.p-out', { data: { pane: 'out' }, 'aria-label': 'Outline' },
    h('nav.body.left'),
    h('div.rail', { onclick: () => toggleOutline(true) },
      h('button.rail-btn', { title: 'Show the outline (o)', 'aria-label': 'Show the outline' }, '»'),
      h('span.rail-lab', { text: 'Outline' })));
  const ghost = h('section.pane.ghost', { 'aria-hidden': 'true' }, h('div'));
  const links = document.createElementNS(SVG, 'svg');
  links.setAttribute('class', 'links');
  const plane = h('div.plane', null, ghost);
  plane.prepend(links);
  /** Which file's tree a side trip belongs to: pane id to root path. */
  const treeOf = new Map<string, string>();
  const keyOf = (path: string) => `file:${path}`;
  const rootOf = (path: string) => S.canvas.roots.find((r) => r.path === path);
  /**
   * Opens a file on the canvas as the root of a new tree. Each pane sits in a wrapper as tall as the
   * lanes it spans, and sticks to the top of the view inside it.
   */
  function makeRoot(path: string): RootPane {
    const r: RootPane = {
      path, focusKey: '', width: 1, whole: S.view.whole, find: { open: false, q: '', hits: [], at: -1 },
      el: h('section.pane.p-home', { data: { pane: 'home', root: path }, 'aria-label': 'A file of the change, the root of a tree of side trips' }),
    };
    r.el.append(h('header.pane-h'), h('main.body.main'),
      // On the map: a card to click, with a button that closes this file's tree.
      h('div.shade', { onclick: () => zoomTo('home') },
        h('div.shade-lab'),
        h('button.shade-x', {
          title: 'Close this file and its side trips', 'aria-label': 'Close this file and its side trips',
          onmouseenter: () => doomTree(r.path, true), onmouseleave: () => doomTree(r.path, false),
          onclick: (e: Event) => { e.stopPropagation(); closeTree(r.path); },
        }, '×')));
    plane.append(h('div.span', null, r.el));
    S.canvas.roots.push(r);
    return r;
  }
  /** The current file's pane: "your place". It changes when another tree becomes the current one. */
  let home = makeRoot('').el;
  const sizer = h('div.sizer', null, plane);
  strip.append(h('div.space', null, out, sizer));
  root.append(head, h('div.wrap', null, strip));
  container.append(root);
  const paneEls = new Map<string, HTMLElement>();
  const paneEl = (pid: string) => (pid === 'home' ? home : pid === 'out' ? out : paneEls.get(pid));

  // ------------------------------------------------------------------ data
  const shown = () => (S.data.summary?.files ?? []).filter((f) => f.disposition === 'shown');
  const skipped = () => (S.data.summary?.files ?? []).filter((f) => f.disposition === 'skipped');
  const fileOf = (path: string) => S.data.summary?.files.find((f) => f.path === path);
  const segsOf = (path: string) => S.data.byPath.get(path) ?? [];
  const viewedOf = (key: string) => S.data.state.viewed[key] ?? 'unviewed';
  const fileDone = (path: string) => segsOf(path).length > 0 && segsOf(path).every((s) => viewedOf(s.key) === 'viewed');
  const fileChanged = (path: string) => segsOf(path).some((s) => viewedOf(s.key) === 'changed');
  const homeKey = () => keyOf(S.canvas.path);
  /** The tree a pane belongs to; 'home' is the current file's root. */
  const treeKey = (pid: string) => keyOf(pid === 'home' ? S.canvas.path : treeOf.get(pid) ?? S.canvas.path);
  /** A pane's key among the boxes of the canvas: roots are keyed by their file. */
  const boxKey = (pid: string) => (pid === 'home' ? `root:${S.canvas.path}` : pid);

  function groups() {
    const byDir = new Map<string, ChangedFile[]>();
    for (const f of shown()) (byDir.get(dirOf(f.path)) ?? byDir.set(dirOf(f.path), []).get(dirOf(f.path))!).push(f);
    const lines = (fs: ChangedFile[]) => fs.reduce((n, f) => n + f.additions + f.deletions, 0);
    const rank = (f: ChangedFile) => (isTest(f.path) ? 2 : f.class === 'source' ? 0 : 1);
    return [...byDir]
      .map(([dir, files]) => ({ dir, lines: lines(files), files: files.sort((a, b) => rank(a) - rank(b) || b.additions + b.deletions - (a.additions + a.deletions)) }))
      .sort((a, b) => b.lines - a.lines);
  }
  const order = () => (S.canvas.mode === 'files' ? [...shown()].sort((a, b) => dirOf(a.path).localeCompare(dirOf(b.path)) || base(a.path).localeCompare(base(b.path))) : groups().flatMap((g) => g.files));

  function progress() {
    let done = 0;
    let total = 0;
    for (const s of S.data.segments) {
      total += s.additions + s.deletions;
      if (viewedOf(s.key) === 'viewed') done += s.additions + s.deletions;
    }
    return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
  }

  function view(path: string): Promise<FileView> {
    let v = S.data.views.get(path);
    if (!v) S.data.views.set(path, (v = client.call('file.get', { changeSetId: id(), path })));
    return v;
  }
  function tokens(v: FileView, side: 'old' | 'new'): Tok[][] {
    const key = `${v.path}\0${side}`;
    let t = S.data.tokens.get(key);
    if (!t) S.data.tokens.set(key, (t = highlightLines(fileOf(v.path)?.language, (side === 'old' ? v.oldText : v.newText) ?? '')));
    return t;
  }

  async function load() {
    try {
      S.data.summary = await client.openChange(S.view.scope);
      const [{ segments }, state] = await Promise.all([client.call('segments.list', { changeSetId: id() }), client.call('review.get', { changeSetId: id() })]);
      S.data.segments = segments;
      S.data.byPath = new Map();
      for (const s of segments) (S.data.byPath.get(s.path) ?? S.data.byPath.set(s.path, []).get(s.path)!).push(s);
      S.data.state = state;
      S.data.views.clear();
      S.data.blames.clear();
      S.data.inquiries = await client.call('notes.get', { changeSetId: id() }).then((r) => r.inquiries, () => []);
      S.data.tokens.clear();
      // The first time, the canvas is put back as it was kept with the review: the files that were
      // open, the side trips from each, and where the reviewer was.
      if (!canvasLoaded && !canvasRefused) {
        try {
          restoreCanvas(await client.call('canvas.get', { changeSetId: id() }), new Set(order().map((f) => f.path)));
          canvasLoaded = true;
        } catch {
          // What is kept could not be read (it may be from a newer raven). This page then keeps its
          // canvas to itself: it must not save over a record it could not read.
          canvasRefused = true;
        }
      }
      const list = order();
      if (!list.some((f) => f.path === S.canvas.path)) {
        S.canvas.path = list[0]?.path ?? '';
        S.canvas.focusKey = '';
      }
      // Trees stay across a reload, except those of files that left the change. The current file takes
      // over a root that lost its file (or the first, empty one) before a new root is made for it.
      const paths = new Set(list.map((f) => f.path));
      const lost = S.canvas.roots.filter((r) => !paths.has(r.path) && r.path !== S.canvas.path);
      for (const r of lost) S.canvas.trails.closeAll(keyOf(r.path));
      let cur = rootOf(S.canvas.path);
      if (!cur) {
        cur = lost.shift() ?? makeRoot(S.canvas.path);
        cur.path = S.canvas.path;
      }
      for (const r of lost) {
        r.el.parentElement?.remove();
        S.canvas.roots.splice(S.canvas.roots.indexOf(r), 1);
      }
      home = cur.el;
      S.view.error = '';
      // Started now, so the project is read by the time a name is looked up.
      void watchServers(true);
      void watchAnswers();
      void watchNotes();
    } catch (err) {
      S.view.error = err instanceof Error ? err.message : String(err);
    }
    render();
  }

  // ------------------------------------------------------------------ header
  function renderHead() {
    const s = S.data.summary;
    if (!s) {
      fill(head, h('div.ttl', { text: S.view.error ? 'The review could not open' : 'Opening the review…' }), S.view.error ? h('p.muted', { text: S.view.error }) : null);
      return;
    }
    const p = progress();
    const unsent = S.data.state.comments.filter((c) => !c.sent).length;
    const bases = baseBar(s);
    const waiting = waitingBar(unsent);
    const sharedBar = copyBar();
    head.replaceChildren(
      h('div.head-top', null,
        h('div', { style: { minWidth: '0' } },
          h('h1.ttl', { text: s.title, title: s.title }),
          h('div.meta', null,
            s.pullRequest ? h('b', { text: `#${s.pullRequest}` }) : null,
            h('span.mono', { text: `${s.worktree ? 'working tree' : s.head} against ${s.baseRef}` }),
            h('span', { text: `${fmt(s.total.files)} files` }),
            h('span.mono.a', { text: `+${fmt(s.total.additions)}` }),
            h('span.mono.d', { text: `−${fmt(s.total.deletions)}` }))),
        h('div.acts', null,
          h('div.seg', { role: 'group', 'aria-label': 'View' },
            h('button' + (S.canvas.mode === 'outline' ? '.on' : ''), { onclick: () => setMode('outline'), text: 'Outline', 'aria-pressed': String(S.canvas.mode === 'outline') }),
            h('button' + (S.canvas.mode === 'files' ? '.on' : ''), { onclick: () => setMode('files'), text: 'Files', 'aria-pressed': String(S.canvas.mode === 'files') })),
          live ? h('button.btn', { onclick: () => toggleScope(), title: 'Switch between everything since the base (uncommitted work included) and committed work only' }, S.view.scope === 'all' ? 'Uncommitted included' : 'Committed only') : null,
          h(`button.btn${S.view.history ? '.on' : ''}`, { onclick: () => toggleHistory(), 'aria-pressed': String(S.view.history), title: 'Show which commit last changed each existing line, and where removed code came from' }, 'Line history'),
          h('button.btn', { onclick: () => openFind(), title: 'Find in this file (/)' }, 'Find'),
          live ? h('button.btn.lk', { onclick: () => openServers() }, ...lookupsLabel()) : null,
          client.share ? h('button.btn.share', {
            onclick: () => void shareNow(),
            title: live ? 'Save this review as one file to hand to somebody: the change, your comments and your lines of inquiry' : 'Save a copy of this file with your comments in it, to send back',
          }, live ? 'Share' : 'Save a copy') : null,
          h('button.btn', { onclick: () => void openRules(), title: 'Rules for generated files (r)' }, 'Rules', h('span.count', { text: String(s.skipped.files), title: 'Files skipped by rules' })),
          h('button.btn', { onclick: () => void openComments() }, 'Comments', h('span.count', { text: String(unsent), title: live ? 'Comments not sent yet' : 'Comments of your own' })))),
      ...(sharedBar ? [sharedBar] : []),
      ...(waiting ? [waiting] : []),
      ...(bases ? [bases] : []),
      h('div.bar', { role: 'img', 'aria-label': `${p.pct}% viewed` }, h('i', { style: { width: `${p.pct}%` } })),
      h('div.cap', null,
        h('span', { text: `${p.pct}% viewed: ${fmt(p.done)} of ${fmt(p.total)} changed lines in ${fmt(s.shown.files)} files` }),
        h('span', { text: `${s.skipped.files} files skipped by rules (${fmt(s.skipped.additions + s.skipped.deletions)} lines), not counted` })),
      h('div.journey', { hidden: true }));
    renderJourney();
  }

  // ------------------------------------------------------------------ language servers
  let serversTimer: ReturnType<typeof setTimeout> | undefined;
  /** Redraws the sheet about lookups while it is open. */
  let serversSheet: (() => void) | undefined;

  /**
   * Asks how the language servers for this change stand; with start, starts them. Asked again while
   * one is starting or reading the project, and while the sheet about them is open.
   */
  async function watchServers(start = false) {
    clearTimeout(serversTimer);
    const change = S.data.summary?.id;
    if (!change || S.view.done) return;
    try {
      const status = await client.call('lsp.status', { changeSetId: change, ...(start ? { start: true } : {}) });
      if (S.data.summary?.id !== change) return;
      S.host.servers = status;
    } catch {
      // The change set has gone, or the host has no language servers: lookups stay on text search.
      if (S.data.summary?.id === change) S.host.servers = undefined;
    }
    paintServers();
    const moving = start || !!S.host.servers?.servers.some((s) => s.state === 'starting' || s.state === 'loading');
    if (S.host.servers && (moving || serversSheet)) serversTimer = setTimeout(() => void watchServers(), moving ? 2000 : 5000);
  }

  /** How lookups stand, in a word, for the header: precise, loading, or text search. */
  function lookupsLabel(): Array<string | HTMLElement> {
    const st = S.host.servers;
    const rows = st?.enabled && !st.note ? st.servers : [];
    const busy = rows.filter((s) => s.state === 'starting' || s.state === 'loading');
    const good = rows.filter((s) => s.state === 'ready' || s.state === 'idle');
    const bad = rows.filter((s) => s.state === 'missing' || s.state === 'failed');
    const offered = bad.filter((s) => s.own);
    const why = offered.length
      ? `This repository has its own ${listed(offered.map((s) => s.own!))}, which is not run until you allow it here.`
      : `No language server could be used for ${bad.map((s) => s.name).join(', ')}: those lookups are text searches.`;
    const [text, cls, title] = busy.length ? [`loading ${busy.map((s) => s.name).join(', ')}`, '.warn', 'A language server is reading the project. Until it has, names are looked up by text search.']
      : good.length && !bad.length ? ['precise', '.good', 'Names are looked up by a language server.']
      : good.length ? [`precise for ${good.map((s) => s.name).join(', ')}`, '.warn', why]
      : ['text search', bad.length ? '.warn' : '', st?.note ?? (bad.length ? why : 'Names are looked up by text search.')];
    return ['Lookups', h(`span.tag${cls}`, { text, title })];
  }

  function paintServers() {
    $('.btn.lk', head)?.replaceChildren(...lookupsLabel());
    serversSheet?.();
  }

  function serversView(): Array<HTMLElement | null> {
    const st = S.host.servers;
    const intro = h('p', { text: 'A name you click is looked up by text search at once. The language server for its file then answers precisely, and its answer replaces the first one.' });
    if (!st) return [intro, h('p.muted', { text: 'Nothing is known about language servers here yet.' })];
    const row = (s: LspServer) => {
      const [word, cls] = SERVER_STATE[s.state];
      return [
        h('tr', null,
          h('td', null, h('b', { text: s.name }), s.product ? h('div.muted.fs', { text: s.product }) : null),
          h('td', { text: `${s.languages.join(', ')}: ${fmt(s.files)} file${s.files === 1 ? '' : 's'} here` }),
          h('td', null, h(`span.tag${cls}`, { text: word })),
          h('td.nw', { text: s.memory ? bytes(s.memory) : '' }),
          h('td', null, s.command ? h('div.mono.fs', { text: s.command }) : null, s.folder ? h('div.muted.small', { text: `${s.folder === '.' ? 'for the whole repository' : `for ${s.folder}`}${s.environment ? `, with the project's tools from ${s.environment}` : ''}` }) : null)),
        // The question about the repository's own tools is asked just below: the row only points at it.
        s.own && !st.trust.allowed ? h('tr.why', null, h('td', { colSpan: 5, text: `None is on the PATH. This repository has its own ${s.own}, which has not been allowed: see below.` }))
          : s.note ? h('tr.why', null, h('td', { colSpan: 5, text: s.note })) : null,
      ];
    };
    return [
      intro,
      st.enabled ? null : h('div.box.warn', { text: 'Language servers are turned off in the settings, so every lookup is a text search.' }),
      st.note ? h('div.box.warn', { text: st.note }) : null,
      st.servers.length
        ? h('table.rt.srv', null, h('tr', null, h('th', { text: 'Server' }), h('th', { text: 'Serves' }), h('th', { text: 'State' }), h('th', { text: 'Memory' }), h('th', { text: 'Runs' })), ...st.servers.flatMap(row))
        : h('p.muted', { text: 'No file in this change is in a language that a server is set up for.' }),
      h('p.muted.small', {
        text: (st.used ? `All language servers together hold ${bytes(st.used)}${st.budget ? ` of the ${bytes(st.budget)} they may.` : '. No limit is set.'}` : st.budget ? `All language servers together may hold ${bytes(st.budget)}.` : 'No limit is set on the memory language servers hold.')
          + (st.budget ? ' Past that, the one asked longest ago is stopped.' : ''),
      }),
      h('h3', null, "This repository's own tools"),
      ...ownToolsView(st),
      h('h3', null, 'Settings'),
      h('p', null, h('span.mono', { text: st.settings.file }), st.settings.exists ? ' is read again whenever it changes.' : ' does not exist yet, so the built-in settings are in use. Create it to change them.',
        ' It is yours: nothing in a repository under review can change which programs run.'),
      st.settings.problems.length ? h('div.box.warn', null, h('b', { text: 'Mistakes in the file. Each is left at its built-in value.' }), h('ul.plain', null, st.settings.problems.map((p) => h('li', { text: p })))) : null,
      h('details', null, h('summary', { text: 'What the file can say' }), h('pre.eg', { text: SETTINGS_EXAMPLE })),
    ];
  }

  /**
   * The person's answer about the repository's own installed tools: asked for when a server of this
   * change is among them, and always there to give or take back.
   */
  function ownToolsView(st: LspStatus): Array<HTMLElement | null> {
    const t = st.trust;
    const offers = [...new Set(st.servers.map((s) => s.own).filter((own): own is string => !!own))];
    let sent = false;
    const answer = (allowed: boolean) => async () => {
      // Pressed once. The button is not disabled meanwhile: a disabled button loses the focus, and
      // with it the keyboard would leave the sheet.
      if (sent) return;
      sent = true;
      try {
        S.host.servers = await client.call('lsp.trust', { changeSetId: id(), allowed });
      } catch (err) {
        sent = false;
        toast(err instanceof Error ? err.message : String(err));
      }
      paintServers();
      void watchServers();
      // Panes that were told "not allowed" are asked again, and those that had a server no longer do.
      refreshSymbolPanes();
    };
    if (t.allowed) {
      return [h('p', null,
        t.by === 'settings'
          ? 'Allowed by trust in the settings file. '
          : `Allowed, in every worktree of ${t.repository}. `,
        'When no server for a language is on the PATH, one that this repository\'s dependencies installed is run.'),
        t.by === 'choice' ? h('button.btn.sm', { onclick: answer(false) }, 'Stop allowing') : null];
    }
    const risk = 'Such a server is a program that the repository\'s dependencies chose, and a pull request can change which one gets installed. Allow it for repositories whose dependencies you trust.';
    const scope = `Your answer is for the repository: it holds in every worktree of ${t.repository}, and is kept on this machine.`;
    if (!offers.length) {
      return [
        h('p', { text: `Not allowed. A language server that this repository's dependencies installed, in node_modules or a Python virtual environment, is not run. No server of this change is waiting on that. ${scope}` }),
        h('button.btn.sm', { onclick: answer(true) }, "Allow this repository's tools"),
      ];
    }
    return [h('div.box.warn.ask', null,
      h('p', null, h('b', { text: `This repository has its own ${listed(offers)}, and it has not been run.` })),
      h('p', { text: risk }),
      h('p.muted.small', { text: scope }),
      h('button.btn.pri', { onclick: answer(true) }, "Allow this repository's tools"))];
  }

  /** Looks names up again in the panes that have no precise answer, after something that could change that. */
  function refreshSymbolPanes() {
    for (const r of S.canvas.roots) {
      for (const p of S.canvas.trails.get(keyOf(r.path))) {
        const body = p.target.kind === 'symbol' ? $('.body', paneEls.get(p.id)) : null;
        if (body && !$('.tag.asking', body)) void fillTrip(p, body);
      }
    }
  }

  function openServers() {
    const body = h('div');
    openSheet('Lookups', body);
    let drawn = '';
    // Redrawn only when what it shows has changed: it is asked about every few seconds while open,
    // and a redraw must not take the focus from a button or fold the example back up.
    serversSheet = () => {
      const now = JSON.stringify(S.host.servers ?? null, (key, value: unknown) => ((key === 'memory' || key === 'used') && typeof value === 'number' ? bytes(value) : value));
      if (now === drawn) return;
      drawn = now;
      const held = body.contains(document.activeElement);
      const unfolded = !!$<HTMLDetailsElement>('details', body)?.open;
      fill(body, ...serversView());
      const example = $<HTMLDetailsElement>('details', body);
      if (example) example.open = unfolded;
      // The button that was pressed may be gone (Allow becomes Stop allowing): keep the keyboard in the sheet.
      if (held && sheet && !sheet.contains(document.activeElement)) $<HTMLButtonElement>('.sheet-h .btn', sheet)?.focus();
    };
    serversSheet();
    void watchServers();
  }

  // ------------------------------------------------------------------ sharing
  /** Saves a file to the reader's machine. */
  function download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
    const link = h('a', { href: url, download: name, style: { display: 'none' } });
    root.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  let sharing = false;
  /** Makes the file for this review as it stands and saves it; from a copy, saves the copy with the reader's comments in it. */
  async function shareNow() {
    const share = client.share;
    if (!share || sharing || !S.data.summary) return;
    sharing = true;
    toast(live ? 'Making the file: reading every shown file and each pane on the canvas.' : 'Saving a copy.');
    try {
      // The file carries the canvas as it is now, not as it was last saved.
      await saveCanvas();
      const { name, html } = await share(id());
      download(name, html);
      const own = S.data.state.comments.filter((c) => !c.sent).length;
      toast(live
        ? `Saved ${name}. It holds the code this review shows, so send it only to those who may read that code.`
        : `Saved ${name}${own ? ` with your ${own} comment${own === 1 ? '' : 's'}` : ''}. Send it back to whoever shared this review.`);
    } catch (err) {
      toast(`The file could not be made: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      sharing = false;
    }
  }

  /** Shown on a copy of a review: whose it is, what a reader can do with it, and the name their comments are signed with. */
  function copyBar(): HTMLElement | null {
    const shared = client.shared;
    if (!shared) return null;
    const name = h('input', { type: 'text', value: shared.name() ?? '', placeholder: 'your name', 'aria-label': 'The name your comments are signed with', size: '14' });
    name.addEventListener('change', async () => {
      shared.setName(name.value);
      S.data.state = await client.call('review.get', { changeSetId: id() });
      void renderHome(false);
    });
    return h('div.basebar.copybar', { role: 'group', 'aria-label': 'About this copy' },
      h('span', { text: `This is a copy of ${shared.by ? `${shared.by}'s review` : 'a review'}, as it stood on ${new Date(shared.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. Read it, walk its side trips, and add comments of your own: they stay in this browser until you save a copy to send back.` }),
      h('label.sign', null, 'Sign comments as ', name));
  }

  /** How often the page asks whether a command is waiting for the review's answer. */
  const ANSWER_POLL_MS = 3000;
  let answersTimer: ReturnType<typeof setTimeout> | undefined;
  /** Asks where the answer stands, now and every few seconds: commands start and stop waiting on their own. */
  async function watchAnswers() {
    clearTimeout(answersTimer);
    if (!client.answers || S.view.done) return;
    try {
      const now = await client.answers.state();
      const before = S.host.answer;
      S.host.answer = now;
      if (!before || before.waiting !== now.waiting || before.ready !== now.ready) renderHead();
    } catch {
      // Asked again below; a host that has gone is said so by the host's own client.
    }
    if (!S.view.done) answersTimer = setTimeout(() => void watchAnswers(), ANSWER_POLL_MS);
  }

  // ------------------------------------------------------------------ lines of inquiry, written out
  // Somebody (an agent, through its host) can write an explanation of the change into the review: a
  // question, its answer in a few sentences, and the places that show it, each with a note. The page
  // shows a note wherever its lines are shown, lists the inquiries in the outline, and walks one as
  // a line of panes. A note explains; it is no comment, and never part of the review's answer.
  const NOTES_POLL_MS = 5000;
  let notesTimer: ReturnType<typeof setTimeout> | undefined;
  /** Asks every little while whether anything was written; a copy of a review has what it came with. */
  async function watchNotes() {
    clearTimeout(notesTimer);
    if (!live || S.view.done || !S.data.summary) return;
    const change = S.data.summary.id;
    try {
      const { inquiries } = await client.call('notes.get', { changeSetId: change });
      if (S.data.summary?.id === change && JSON.stringify(inquiries) !== JSON.stringify(S.data.inquiries)) {
        const known = new Set(S.data.inquiries.map((q) => `${q.id} ${q.at}`));
        const fresh = inquiries.filter((q) => !known.has(`${q.id} ${q.at}`));
        S.data.inquiries = inquiries;
        showNotes();
        if (fresh.length) toast(`${fresh.at(-1)!.author} wrote out a line of inquiry: "${fresh.at(-1)!.title}". It is at the top of the outline.`);
      }
    } catch {
      // Asked again below.
    }
    if (!S.view.done) notesTimer = setTimeout(() => void watchNotes(), NOTES_POLL_MS);
  }
  /** Draws again everything that shows notes: the outline, each open file, each pane on a place. */
  function showNotes() {
    renderOutline();
    for (const r of S.canvas.roots) if (r.path) void redrawInPlace(r);
    for (const r of S.canvas.roots) {
      for (const p of S.canvas.trails.get(keyOf(r.path))) {
        const body = p.target.kind === 'place' ? $('.body', paneEls.get(p.id)) : null;
        if (body) void fillTrip(p, body);
      }
    }
  }
  /** Every note about a file, each with the inquiry it is a stop of and its number there. */
  const notesOf = (path: string) => S.data.inquiries.flatMap((q) => q.stops.flatMap((stop, i) => (stop.path === path ? [{ q, stop, i }] : [])));
  /** Text with `names` from the code set as code, a paragraph for each block of it. */
  const prose = (body: string) => body.split(/\n\s*\n/).map((para) => h('p', null, para.split('`').map((part, i) => (i % 2 ? h('code', { text: part }) : part))));
  /** A note, under the lines it is about. */
  function explEl(q: Inquiry, stop: NoteStop, i: number) {
    const lines = stop.line === undefined ? 'this file' : stop.endLine ? `lines ${stop.line} to ${stop.endLine}` : `line ${stop.line}`;
    return h(`div.expl${stop.stale ? '.stale' : ''}`, { data: { stop: stop.id } },
      h('div.expl-h', null,
        h('span.tag.exp', { text: 'explained' }),
        h('span', { title: q.title, text: `${q.title}, ${i + 1} of ${q.stops.length}: ${lines}` }),
        h('span.sp'),
        h('span.muted', { text: stop.author ?? q.author }),
        live ? h('button.link', { title: 'Remove this note', onclick: () => void removeInquiry(q, stop.id) }, 'Remove') : null),
      stop.stale ? h('div.expl-w', { text: stop.line === undefined ? 'This file has gone since this was written.' : 'These lines have changed since this was written.' }) : null,
      h('div.expl-b', null, prose(stop.body)),
      q.stops.length > 1 ? h('div.expl-f', null,
        i > 0 ? h('button.link', { onclick: () => walk(q, i - 1) }, 'Previous stop') : null,
        i < q.stops.length - 1 ? h('button.link', { onclick: () => walk(q, i + 1) }, 'Next stop') : null) : null);
  }
  /**
   * Walks a line of inquiry: lays its stops out as one line of panes, in their order, and goes to
   * one of them. A first stop in a file of the change makes that file your place; every other stop
   * is a pane opened from the stop before it. Walked again, the panes that are open are gone back to.
   */
  function walk(q: Inquiry, at = 0) {
    const first = q.stops[0];
    if (!first) return;
    const rooted = fileOf(first.path)?.disposition === 'shown';
    if (rooted && first.path !== S.canvas.path) goFile(first.path);
    S.view.inquiry = q.id;
    let from = 'home';
    const panes: string[] = [];
    for (const [i, stop] of q.stops.entries()) {
      if (i === 0 && rooted) { panes.push('home'); continue; }
      const { pane, existing } = S.canvas.trails.open(homeKey(), { kind: 'place', path: stop.path, line: stop.line ?? 1 }, from);
      if (!live && !existing) asked.add(pane.id);
      from = pane.id;
      panes.push(pane.id);
    }
    renderOutline();
    renderTrips();
    const pid = panes[Math.min(at, panes.length - 1)]!;
    setFocus(pid);
    const stop = q.stops[Math.min(at, q.stops.length - 1)]!;
    if (pid === 'home') void renderHome(false).then(() => { if (stop.line) flash(stop.path, stop.line); else $('.main', home)!.scrollTop = 0; });
    savePosition();
  }
  /** Takes a line of inquiry out of the review, or one note of it. */
  async function removeInquiry(q: Inquiry, stop?: string) {
    await client.call('notes.remove', { changeSetId: id(), id: q.id, ...(stop ? { stop } : {}) });
    S.data.inquiries = (await client.call('notes.get', { changeSetId: id() })).inquiries;
    showNotes();
  }
  /** Where a note of the reviewer's own goes: the line of inquiry being walked, else one of their own, called Notes. */
  const notesHome = () => S.data.inquiries.find((q) => q.id === S.view.inquiry);
  async function addNote(path: string, line: number, body: string) {
    const to = notesHome();
    const q = await client.call('notes.add', { changeSetId: id(), ...(to ? { inquiry: to.id } : {}), stop: { path, line, body } });
    S.data.inquiries = (await client.call('notes.get', { changeSetId: id() })).inquiries;
    S.view.inquiry = q.id;
    showNotes();
  }
  /** The inquiries, at the top of the outline. The one being walked says what it adds up to and lists its stops. */
  function inquiryList(): Array<HTMLElement | null> {
    if (!S.data.inquiries.length) return [];
    return [
      h('div.grp', null, h('span', { text: 'Lines of inquiry' }), h('span.n', { text: String(S.data.inquiries.length) })),
      ...S.data.inquiries.flatMap((q) => {
        const open = S.view.inquiry === q.id;
        return [
          h(`button.iq${open ? '.cur' : ''}`, { data: { inquiry: q.id }, title: `Walk it: its ${q.stops.length} stop${q.stops.length === 1 ? '' : 's'} open as a line of panes`, onclick: () => walk(q) },
            h('span.fn', { text: q.title }), h('span.fs.muted', { text: `${q.stops.length} stop${q.stops.length === 1 ? '' : 's'}` })),
          open ? h('div.iq-b', null,
            h('div.muted.fs', { text: `Begun by ${q.author}. It explains; it asks nothing of anybody.` }),
            q.summary ? h('div.iq-s', null, prose(q.summary)) : null,
            h('ol.iq-l', null, q.stops.map((stop, i) => h('li', null, h(`button.link${stop.stale ? '.stale' : ''}`, { title: stop.body, onclick: () => walk(q, i) }, `${base(stop.path)}${stop.line ? `:${stop.line}` : ''}`)))),
            live ? h('button.link', { onclick: () => void removeInquiry(q) }, 'Remove it from this review') : null) : null,
        ];
      }),
    ];
  }

  /** Shown when a command is waiting for the review's answer, or an answer waits for a command: what stands, and what to do. */
  function waitingBar(unsent: number): HTMLElement | null {
    const a = S.host.answer;
    if (!client.answers || !a) return null;
    if (a.ready) {
      return h('div.basebar.waitbar', { role: 'group', 'aria-label': 'Your answer' },
        h('span', { text: a.ready === 'approval' ? 'Your approval goes to the next command that asks for this review.' : `Your ${unsent === 1 ? 'comment goes' : 'comments go'} to the next command that asks for this review.` }),
        h('button.btn.sm', { onclick: async () => { await client.answers!.takeBack().catch(() => {}); void watchAnswers(); } }, 'Take it back'));
    }
    if (!a.waiting) return null;
    return h('div.basebar.waitbar', { role: 'group', 'aria-label': 'Answer this review' },
      h('span', { text: `${a.who} is waiting for your answer${unsent ? `. You have ${unsent} comment${unsent === 1 ? '' : 's'} to send.` : ': comments, or approval with none.'}` }),
      h('button.btn.sm.pri', { onclick: () => void openComments() }, 'Answer'));
  }

  /** The review has been answered. Its host goes away, so the page says what happened and stops. */
  function ended(title: string, text: string) {
    S.view.done = true;
    clearInterval(canvasWatch);
    clearTimeout(serversTimer);
    clearTimeout(answersTimer);
    clearTimeout(notesTimer);
    clearTimeout(toastTimer);
    sheet = null;
    serversSheet = undefined;
    root.replaceChildren(h('div.finished', { role: 'status' }, h('h1', { text: title }), h('p', { text }), h('p.muted', { text: 'You can close this tab.' })));
  }

  /**
   * Shown when the change could be reviewed against more than one base (a pull request into another
   * branch, a branch built on unmerged work), or when the host's base could not be used.
   */
  function baseBar(s: Opened): HTMLElement | null {
    const options = s.baseOptions ?? [];
    const cur = options.find((o) => o.current);
    const others = options.filter((o) => !o.current);
    if (!s.baseNote && !(cur && others.length)) return null;
    const def = options.find((o) => o.kind === 'default');
    const unmerged = others.find((o) => o.kind === 'requested' && !o.onDefault) ?? others.find((o) => o.kind === 'parent' && !o.onDefault);
    let text = '';
    if (cur && others.length) {
      if (cur.kind === 'default' && unmerged) {
        text = `${capital(unmerged.why)} is ${unmerged.ref}, which is not in ${cur.ref} yet. This review against ${cur.ref} includes the work on that branch too.`;
      } else {
        text = `This review is against ${cur.ref}, ${cur.why}${def && !cur.onDefault ? `, which is not in ${def.ref} yet` : ''}.`;
        if (cur.kind === 'requested' || cur.kind === 'parent') text += ' It shows only the work on this branch.';
      }
    }
    const counts = (t: Totals) => `${fmt(t.files)} files, +${fmt(t.additions)} −${fmt(t.deletions)}`;
    return h('div.basebar', { role: 'group', 'aria-label': 'Base of the review' },
      s.baseNote ? h('span.base-note', { text: s.baseNote }) : null,
      text ? h('span', { text }) : null,
      (live ? others : []).map((o) => h('button.btn.sm', { title: `${o.ref} is ${o.why}`, onclick: () => void switchBase(o) },
        `Review against ${o.ref}`, h('span.muted', { text: counts(o.total) }))));
  }

  async function switchBase(o: BaseOption) {
    try {
      await client.call('review.setBase', { changeSetId: id(), base: o.ref });
    } catch (err) {
      return toast(err instanceof Error ? err.message : String(err));
    }
    await load();
    const s = S.data.summary;
    if (s && !S.view.error) toast(`Reviewing against ${s.baseRef}: ${fmt(s.total.files)} files, +${fmt(s.total.additions)} −${fmt(s.total.deletions)}.`);
  }

  /** The trail bar: the line of inquiry in view, from its file to the line's end, and what else is open. */
  function renderJourney() {
    const bar = $('.journey', head);
    if (!bar) return;
    const trips = S.canvas.roots.reduce((n, r) => n + S.canvas.trails.get(keyOf(r.path)).length, 0);
    bar.hidden = !trips && S.canvas.roots.length < 2;
    if (bar.hidden) return void bar.replaceChildren();
    // The lane in view belongs to one tree. Left to right: its file, then every pane that spans the lane.
    const owner = S.canvas.roots.find((r) => { const b = S.view.boxes.get(`root:${r.path}`); return !!b && covers(b, S.view.lane); }) ?? rootOf(S.canvas.path)!;
    const line = S.canvas.trails.get(keyOf(owner.path)).filter((p) => { const b = S.view.boxes.get(p.id); return !!b && covers(b, S.view.lane); }).sort((p, q) => S.view.boxes.get(p.id)!.x - S.view.boxes.get(q.id)!.x);
    const lines = S.canvas.roots.reduce((n, r) => n + S.canvas.trails.lines(keyOf(r.path)), 0);
    const go = (pid: string) => {
      switchRoot(owner.path);
      if (S.view.map) zoomTo(pid);
      else setFocus(pid);
    };
    const chip = (pid: string, key: string, text: string, cls = '') => h(`button.chip${cls}`, { data: { chip: key }, title: text, onclick: () => go(pid), text });
    bar.replaceChildren(
      h('span.lab', { text: 'This line' }),
      chip('home', `root:${owner.path}`, base(owner.path), '.home'),
      ...line.flatMap((p) => [h('span.sep', { text: '›' }), chip(p.id, p.id, label(p.target))]),
      h('span.sp'),
      h('span.lab.tally', { text: `${lines} line${lines === 1 ? '' : 's'} of inquiry${S.canvas.roots.length > 1 ? ` in ${S.canvas.roots.length} files` : ''}` }),
      h(`button.btn.sm${S.view.map ? '.on' : ''}`, { onclick: () => toggleMap(), title: 'Every line of inquiry at once (m)', 'aria-pressed': String(S.view.map) }, 'Map'),
      h('button.btn.sm', { onclick: goHome, title: 'Esc' }, 'Back to my place'),
      h('button.btn.sm', { onclick: closeAll, title: 'Close the side trips of this file. Close other files from the map.' }, 'Close side trips'));
    edges();
  }

  // ------------------------------------------------------------------ outline pane
  function renderOutline() {
    const body = $('.left', out)!;
    const y = body.scrollTop;
    // Rebuilding the list removes the button that was clicked, and keyboard focus with it. The keys
    // belong to the panel while focus is inside it, so hand the focus to the panel itself.
    const held = body.contains(body.ownerDocument.activeElement);
    const items: Array<HTMLElement | null> = [];
    if (S.data.summary) {
      items.push(h('div.lhead', null,
        h('div.lt', { text: S.canvas.mode === 'outline' ? 'Outline' : 'Files' }),
        h('span.sp'),
        h('span.muted.fs', { text: `${shown().length} files` }),
        h('button.x.fold', { title: 'Hide the outline (o)', 'aria-label': 'Hide the outline', onclick: () => toggleOutline(false) }, '«')));
      items.push(...inquiryList());
      if (S.canvas.mode === 'outline') {
        items.push(h('p.note2', { text: 'Grouped by package, largest change first; tests after the code they test. An agent-written guide will replace this order.' }));
        for (const g of groups()) {
          items.push(h('div.grp', { title: g.dir }, h('span', { text: g.dir || '(repository root)' }), h('span.n', { text: fmt(g.lines) })));
          for (const f of g.files) items.push(fileRow(f), f.path === S.canvas.path ? declList(f.path) : null);
        }
      } else {
        let dir: string | undefined;
        for (const f of order()) {
          if (dirOf(f.path) !== dir) items.push(h('div.grp', { title: (dir = dirOf(f.path)) }, h('span', { text: dir || '(repository root)' })));
          items.push(fileRow(f), f.path === S.canvas.path ? declList(f.path) : null);
        }
      }
      items.push(shelf());
    }
    body.replaceChildren(...items.filter((x): x is HTMLElement => !!x));
    body.scrollTop = y;
    if (held) root.focus({ preventScroll: true });
  }

  function fileRow(f: ChangedFile) {
    const cls = `${f.path === S.canvas.path ? '.cur' : ''}${fileDone(f.path) ? '.done' : ''}${fileChanged(f.path) ? '.changed' : ''}`;
    return h(`button.fr${cls}`, { data: { file: f.path }, title: f.path, onclick: () => goFile(f.path) },
      h(`span.st.${STATUS_LETTER[f.status] ?? 'M'}`, { text: STATUS_LETTER[f.status] ?? 'M' }),
      h('span.fn', { text: base(f.path) }),
      h('span.fs', null, h('span.a', { text: `+${f.additions}` }), f.deletions ? h('span.d', { text: ` −${f.deletions}` }) : null));
  }

  function declList(path: string) {
    const segs = segsOf(path);
    if (segs.length < 2) return null;
    return h('div.decls', null, segs.map((s) =>
      h(`button.dl${s.key === S.canvas.focusKey ? '.cur' : ''}${viewedOf(s.key) === 'viewed' ? '.done' : ''}`, { data: { key: s.key }, onclick: () => focusSegment(s.key) },
        h('span.k', { text: unitKind(s) }), h('span.fn', { text: unitName(s) }), h('span.sp'), h('span.a', { text: `+${s.additions}` }))));
  }

  function shelf() {
    const el = h('div.shelf');
    const list = skipped();
    el.append(h('button.shelf-h', { 'aria-expanded': String(S.view.shelfOpen), onclick: () => { S.view.shelfOpen = !S.view.shelfOpen; renderOutline(); } },
      h('span.lt', { text: `${S.view.shelfOpen ? '▾' : '▸'} Skipped by rules` }), h('span.muted.fs', { text: `${list.length} files` })));
    if (!S.view.shelfOpen) return el;
    const byWhy = new Map<string, ChangedFile[]>();
    for (const f of list) (byWhy.get(describe(f.decidedBy)) ?? byWhy.set(describe(f.decidedBy), []).get(describe(f.decidedBy))!).push(f);
    for (const [why, files] of byWhy) {
      el.append(h('div.sk-g', { text: why }));
      for (const f of files) el.append(h('div.sk', null,
        h('div.sk-top', null, h('span.fn', { title: f.path, text: f.path }), h('span.sp'), h('span.fs.a', { text: `+${f.additions}` })),
        h('div.sk-a', null,
          h('button.link', { onclick: () => openTrip({ kind: 'place', path: f.path, line: 1, label: base(f.path) }, home) }, 'Peek'),
          live ? h('button.link', { onclick: () => void override(f.path, 'show') }, 'Show once') : null)));
    }
    el.append(h('div.sk', null, h('button.btn.sm', { onclick: () => void openRules() }, 'Edit rules')));
    return el;
  }

  // ------------------------------------------------------------------ your place
  /** A root's header. Only the current file's root is "your place". */
  function renderRootHead(r: RootPane) {
    r.el.dataset.root = r.path;
    fill($('.pane-h', r.el)!,
      h('span.tag'),
      h('span.ttl2.mono', { title: r.path, text: r.path ? base(r.path) : '' }),
      forksBadge(),
      h('span.sp'),
      r.path ? showGroup(r) : null,
      widthGroup(r.width, (w) => setWidth(null, w)));
    $('.shade-lab', r.el)!.textContent = r.path ? base(r.path) : 'your place';
    paintRootTags();
    paintForks();
  }
  /** Is a root's file shown whole? Its pane is set to, or something folded in the file was asked for. */
  const wholeOf = (r: RootPane) => r.whole || S.view.expandAll.has(r.path);
  /** How much of its file a root shows: the diff, or every line. */
  function showGroup(r: RootPane) {
    const whole = wholeOf(r);
    const one = (file: boolean, text: string, title: string) => h(`button${file === whole ? '.on' : ''}`, { data: { show: file ? 'file' : 'diff' }, onclick: () => void setWhole(r, file), title, 'aria-pressed': String(file === whole), text });
    return h('div.seg.sm.vseg', { role: 'group', 'aria-label': 'How much of the file is shown' },
      one(false, 'Diff', 'The changed lines, with the lines around them (f)'),
      one(true, 'File', 'The whole file, with the changed lines marked in it (f)'));
  }
  /** A pane's three widths, as buttons: half the view, two thirds of it, all of it. */
  function widthGroup(width: number, set: (width: number) => void) {
    return h('div.seg.sm.wseg', { role: 'group', 'aria-label': 'Width of this pane' }, SIZES.map(([w, short, much]) =>
      h(`button${sameSize(w, width) ? '.on' : ''}`, { data: { w: short }, onclick: () => set(w), title: `As wide as ${much} (w goes through the three widths)`, 'aria-label': capital(much), 'aria-pressed': String(sameSize(w, width)), text: short })));
  }
  /**
   * Sets how a root shows its file. The choice stays with the pane as other files pass through it,
   * and is what a file opened later starts with.
   */
  async function setWhole(r: RootPane, whole: boolean) {
    r.whole = whole;
    if (!whole) S.view.expandAll.delete(r.path);
    S.view.whole = whole;
    writeWholePref(whole);
    await redrawInPlace(r);
  }
  /**
   * Draws a root's file again with the reader's place kept: the line at the top of the view stays
   * where it is, whatever was folded or unfolded above it. A line that is no longer shown hands its
   * place to the next one that is. A reader at the very top stays at the top. With `at`, that line
   * is put at that height instead: a folded run opens where its button was.
   */
  async function redrawInPlace(r: RootPane, at?: { o: number; n: number; y: number }) {
    const main = $('.main', r.el)!;
    if (!at && main.scrollTop > 0) {
      const top = main.getBoundingClientRect().top;
      // The file's header stays at the top of the view, over the code: the first line in view is the one below it.
      const edge = Math.max(top, $('.fb-h', main)?.getBoundingClientRect().bottom ?? top);
      const first = $$('.fb .ln', main).find((el) => el.getBoundingClientRect().bottom > edge + 1);
      if (first) at = { o: Number(first.dataset.o) || 0, n: Number(first.dataset.n) || 0, y: first.getBoundingClientRect().top };
    }
    await renderHome(false, r);
    if (!at) return;
    const { o, n, y } = at;
    const rows = $$('.fb .ln', main);
    // Rows are in the file's order: the first one at or past the line, by whichever numbering both have.
    const row = rows.find((el) => (n > 0 && Number(el.dataset.n) >= n) || (o > 0 && Number(el.dataset.o) >= o)) ?? rows.at(-1);
    if (row) main.scrollTop += row.getBoundingClientRect().top - y;
    keepKeys();
  }

  /** Says which root is your place. Changes the tags in place: a header being clicked must not be rebuilt. */
  function paintRootTags() {
    for (const r of S.canvas.roots) {
      const tag = $('.pane-h .tag', r.el);
      if (!tag) continue;
      tag.textContent = r.path === S.canvas.path ? 'your place' : 'file';
      tag.classList.toggle('good', r.path === S.canvas.path);
    }
  }

  /** Renders a root's file: the current one by default. */
  async function renderHome(scrollToFocus = true, r: RootPane | undefined = rootOf(S.canvas.path)) {
    if (!r) return;
    renderRootHead(r);
    const main = $('.main', r.el)!;
    const f = fileOf(r.path);
    if (!f) {
      main.replaceChildren(h('div.empty', { text: S.view.error || (S.data.summary ? 'No changes to review.' : 'Loading…') }));
      return;
    }
    const v = await view(f.path);
    if (f.path !== r.path) return; // the root moved on to another file while loading
    const current = r.path === S.canvas.path;
    const list = order();
    const i = list.findIndex((x) => x.path === f.path);
    fill(main,
      h('div.crumb', { text: `File ${i + 1} of ${list.length}${S.canvas.mode === 'outline' ? ', in outline order' : ', in path order'}` }),
      current && S.view.find.open ? findBar() : null,
      fileBlock(v, f, { home: true, root: r }),
      h('div.crow', null,
        h('button.btn', { onclick: () => next(-1) }, 'Previous'),
        h('button.btn.pri', { onclick: () => void markFile(true) }, 'Mark viewed and continue'),
        h('button.btn', { onclick: () => next(1) }, 'Next'),
        h('span.muted', { style: { alignSelf: 'center' }, text: 'j and k move, v marks, h and l walk the trail' })));
    // Where the diff folds nothing (a new file, a short one), the two ways of showing it are one.
    const same = !Number($('.fb', main)?.dataset.folds);
    const group = $('.pane-h .vseg', r.el);
    group?.toggleAttribute('data-same', same);
    if (group) group.title = same ? 'Every line of this file is in the diff: both show the same' : '';
    if (current && scrollToFocus && S.canvas.focusKey) scrollToSegment(S.canvas.focusKey, false);
  }

  /** A file's code. In a root's pane (`root`) it is the diff or the whole file, as the pane is set; `around` shows the lines about one line. */
  function fileBlock(v: FileView, f: ChangedFile, opts: { home: boolean; around?: number; root?: RootPane }): HTMLElement {
    const segs = v.segments;
    const segByKey = new Map(segs.map((s) => [s.key, s]));
    const oneSide = f.status === 'added' || f.status === 'deleted';
    const block = h(`section.fb${f.status === 'added' ? '.is-new' : f.status === 'deleted' ? '.is-gone' : ''}`, { data: { path: v.path } });
    const keys = segs.map((s) => s.key);
    const allViewed = keys.length > 0 && keys.every((k) => viewedOf(k) === 'viewed');
    block.append(h('div.fb-h', null,
      h('span.path', { title: v.path }, h('span.dir', { text: dirOf(v.path) }), h('b', { text: base(v.path) })),
      f.status === 'added' ? h('span.tag', { text: 'new file' }) : f.status === 'deleted' ? h('span.tag.bad', { text: 'deleted' }) : f.oldPath ? h('span.tag', { text: `renamed from ${base(f.oldPath)}` }) : null,
      f.generated ? h('span.tag.gen', { title: describe(f.decidedBy), text: f.disposition === 'shown' ? 'generated, shown by rule' : 'generated' }) : null,
      h('span.sp'),
      h('span.mono.a', { text: `+${f.additions}` }), f.deletions ? h('span.mono.d', { text: `−${f.deletions}` }) : null,
      opts.home && keys.length ? h(`button.vw${allViewed ? '.on' : ''}`, { data: { vfile: v.path }, onclick: () => void mark(keys, !allViewed) }, allViewed ? 'Viewed' : 'Mark file viewed') : null));
    if (v.oldText === undefined && v.newText === undefined) {
      block.append(h('div.more', { text: f.binary ? 'Binary file.' : 'This file is too large to show.' }));
      return block;
    }
    const { root: pane } = opts;
    const notes = notesOf(v.path);
    // A line that something is said about is shown with the diff, like a changed one.
    const noted = (row: LineRow) => row.newLine !== undefined && notes.some(({ stop }) => stop.line !== undefined && row.newLine! >= stop.line && row.newLine! <= (stop.endLine ?? stop.line));
    for (const { q, stop, i } of notes) if (stop.line === undefined) block.append(explEl(q, stop, i));
    const folded = opts.around ? [] : diffRows(v, 3, notes.length ? noted : undefined);
    // The whole file keeps every row of the diff, so each line is still marked as added, removed or neither.
    const rows: Row[] = opts.around || (pane && wholeOf(pane)) ? allRows(v) : folded;
    if (pane) block.dataset.folds = String(folded.filter((row) => row.kind === 'gap').length);
    const visible = opts.around ? windowAround(rows as LineRow[], opts.around) : rows;
    const blamed = !!f.oldBlob && !f.binary;
    const code = h(`div.code${oneSide ? '.one' : ''}${blamed ? '.blamed' : ''}`);
    const headed = new Set<string>();
    for (const row of visible) {
      if (row.kind === 'gap') {
        code.append(h('button.gap', {
          title: 'Shows the whole file',
          onclick: (e: MouseEvent) => {
            S.view.expandAll.add(v.path);
            // The run opens where its button was.
            if (pane) void redrawInPlace(pane, { o: row.oldStart, n: row.newStart, y: (e.currentTarget as HTMLElement).getBoundingClientRect().top });
          },
        }, `Show ${row.count} unchanged lines`));
        continue;
      }
      const seg = row.segmentKey ? segByKey.get(row.segmentKey) : undefined;
      if (opts.home && seg && !headed.has(seg.key) && (row.type !== 'context' || f.status === 'added')) {
        headed.add(seg.key);
        code.append(segHeader(seg));
      }
      code.append(lineEl(v, row, opts.home, undefined, oneSide));
      if (row.type !== 'remove') for (const { q, stop, i } of notes) if (stop.line !== undefined && (stop.endLine ?? stop.line) === row.newLine) code.append(explEl(q, stop, i));
      if (opts.home) for (const c of commentsAt(v.path, row)) code.append(noteEl(c));
    }
    block.append(code);
    if (blamed) void decorate(block, f);
    return block;
  }

  function windowAround(rows: LineRow[], line: number): LineRow[] {
    const i = Math.max(0, rows.findIndex((r) => (r.newLine ?? r.oldLine ?? 0) >= line));
    return rows.slice(Math.max(0, i - 12), i + 40);
  }

  function segHeader(s: Segment) {
    const state = viewedOf(s.key);
    return h(`div.seg-h${s.key === S.canvas.focusKey ? '.cur' : ''}`, { data: { key: s.key } },
      unitKind(s) ? h('span.tag', { text: unitKind(s) }) : null,
      h('b', { text: unitName(s) }),
      h('span.mono.a', { text: `+${s.additions}` }), s.deletions ? h('span.mono.d', { text: `−${s.deletions}` }) : null,
      h('span.sp'),
      state === 'changed' ? h('span.tag.warn', { text: 'changed since you viewed it' }) : null,
      s.base ? h('button.vw', { title: 'The commits that shaped this before this change', onclick: () => openTrip({ kind: 'history', path: s.path, start: s.base![0], end: s.base![1], name: unitName(s) }, home) }, 'History') : null,
      h(`button.vw${state === 'viewed' ? '.on' : ''}`, { data: { vkey: s.key }, onclick: () => void mark([s.key], state !== 'viewed') }, state === 'viewed' ? 'Viewed' : 'Mark viewed'));
  }

  function lineEl(v: FileView, row: LineRow, commentable: boolean, mark?: number, oneSide = false) {
    const side = row.type === 'remove' ? 'old' : 'new';
    const n = side === 'old' ? row.oldLine! : row.newLine!;
    const toks = tokens(v, side)[n - 1] ?? [{ text: row.text }];
    return h(`div.ln.${row.type}${mark !== undefined && row.newLine === mark ? '.mark' : ''}`, { data: { o: row.oldLine ?? '', n: row.newLine ?? '' } },
      h('span.lane'),
      oneSide ? h('span.gut', { text: row.newLine ?? row.oldLine ?? '' }) : [h('span.gut', { text: row.oldLine ?? '' }), h('span.gut', { text: row.newLine ?? '' })],
      h('span.mk', { text: row.type === 'add' ? '+' : row.type === 'remove' ? '−' : '' }),
      src(toks),
      commentable ? h('button.cbtn', { title: 'Comment on this line', 'aria-label': `Comment on line ${n}`, text: '+' }) : null);
  }

  /** One line of code. Each name carries its column and the qualifier before it, for lookups. */
  const src = (toks: Tok[]) => {
    let before = '';
    return h('span.src', null, toks.map((t) => {
      const col = before.length;
      const q = t.ident ? QUALIFIER.exec(before)?.[1] : undefined;
      before += t.text;
      if (!t.ident) return t.cls ? h('span', { class: t.cls, text: t.text }) : t.text;
      return h(`span.id${t.cls ? '.' + t.cls.split(' ').join('.') : ''}`, { data: { name: t.text, col: String(col), ...(q ? { q } : {}) }, text: t.text });
    }));
  };

  function commentsAt(path: string, row: LineRow): Comment[] {
    const side = row.type === 'remove' ? 'old' : 'new';
    const line = side === 'old' ? row.oldLine : row.newLine;
    return S.data.state.comments.filter((c) => c.anchor.path === path && c.anchor.side === side && (c.anchor.endLine ?? c.anchor.line) === line);
  }

  /**
   * Is this somebody else's comment? In a review, one that came with a shared copy under another
   * name. In a copy, every comment the copy came with: the reader's own are the ones not sent.
   */
  const theirs = (c: Comment) => (live ? !!c.author && !!c.origin && c.author !== S.data.state.me : c.sent);
  /** Who wrote a comment that is somebody else's. */
  const writer = (c: Comment) => c.author ?? "The review's author";
  /** Whose a comment is and how it stands, in a few words. */
  function commentLabel(c: Comment): string {
    if (theirs(c)) return `${writer(c)}${live ? (c.sent ? ', sent to the agent' : ', from a shared copy, not sent yet') : ''}`;
    if (!live) return 'Your comment, kept in this browser';
    return c.sent ? 'Sent to the agent' : 'Your comment, not sent yet';
  }
  function noteEl(c: Comment) {
    return h(`div.note${c.sent ? '.sent' : ''}${theirs(c) ? '.theirs' : ''}`, null,
      h('div.note-h', null, h('span', { text: commentLabel(c) }), h('span.sp'),
        c.sent ? null : h('button.link', { onclick: () => void removeComment(c.id) }, 'Remove')),
      h('div', { text: c.body }));
  }

  function startComment(row: HTMLElement) {
    if (row.nextElementSibling?.classList.contains('composer')) return void $<HTMLTextAreaElement>('textarea', row.nextElementSibling)?.focus();
    const path = row.closest<HTMLElement>('.fb')?.dataset.path;
    if (!path) return;
    const side = row.classList.contains('remove') ? 'old' : 'new';
    const line = Number(side === 'old' ? row.dataset.o : row.dataset.n);
    const ta = h('textarea', { rows: '3', placeholder: 'What should change, or what do you want to ask?', 'aria-label': 'Comment' });
    const box = h('div.composer', null, ta, h('div.crow', null,
      h('button.btn.pri', { onclick: async () => {
        const body = ta.value.trim();
        if (!body) return void ta.focus();
        const c = await client.call('comment.upsert', { changeSetId: id(), anchor: { path, side, line }, body });
        S.data.state = { ...S.data.state, comments: [...S.data.state.comments.filter((x) => x.id !== c.id), c] };
        box.replaceWith(noteEl(c));
        renderHead();
      } }, 'Add comment'),
      // A note explains the code to whoever reads the review; it is not sent to anybody. On the old side there is nothing to explain: notes are about the code as it stands.
      live && side === 'new' ? h('button.btn.asnote', {
        title: notesHome() ? `Keep this as a note on "${notesHome()!.title}": it explains, and is not sent to anybody` : 'Keep this as a note of your own: it explains, and is not sent to anybody',
        onclick: async () => {
          const body = ta.value.trim();
          if (!body) return void ta.focus();
          await addNote(path, line, body).catch((err: unknown) => toast(err instanceof Error ? err.message : String(err)));
        },
      }, 'Keep as a note') : null,
      h('button.btn', { onclick: () => box.remove() }, 'Cancel')));
    row.after(box);
    ta.focus();
  }

  async function removeComment(commentId: string) {
    await client.call('comment.remove', { changeSetId: id(), id: commentId });
    S.data.state = { ...S.data.state, comments: S.data.state.comments.filter((c) => c.id !== commentId) };
    renderHead();
    void renderHome(false);
  }

  // ------------------------------------------------------------------ find
  function findBar() {
    const input = h('input', { type: 'text', value: S.view.find.q, placeholder: 'Find in this file', 'aria-label': 'Find in this file' });
    const count = h('span.muted.fs', { text: S.view.find.hits.length ? `${S.view.find.at + 1} of ${S.view.find.hits.length}` : S.view.find.q ? 'No matches' : '' });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); void findNext(input.value, e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { S.view.find.open = false; void renderHome(false); }
    });
    queueMicrotask(() => input.focus());
    return h('div.find', null, input, count,
      h('button.btn.sm', { onclick: () => void findNext(input.value, -1) }, 'Previous'),
      h('button.btn.sm', { onclick: () => void findNext(input.value, 1) }, 'Next'),
      h('button.x', { title: 'Close find', onclick: () => { S.view.find.open = false; void renderHome(false); } }, '×'));
  }

  function openFind() {
    S.view.find.open = true;
    void renderHome(false);
  }

  async function findNext(q: string, dir: number) {
    const v = await view(S.canvas.path);
    if (q !== S.view.find.q) {
      S.view.find.q = q;
      const needle = q.toLowerCase();
      S.view.find.hits = needle ? allRows(v).flatMap((r, i) => (r.text.toLowerCase().includes(needle) ? [i] : [])) : [];
      S.view.find.at = -1;
    }
    if (!S.view.find.hits.length) return void renderHome(false);
    S.view.find.at = (S.view.find.at + dir + S.view.find.hits.length) % S.view.find.hits.length;
    const row = allRows(v)[S.view.find.hits[S.view.find.at]!]!;
    S.view.expandAll.add(v.path);
    await renderHome(false);
    const sel = row.type === 'remove' ? `.ln[data-o="${row.oldLine}"].remove` : `.ln[data-n="${row.newLine}"]:not(.remove)`;
    const el = $(`.main .fb[data-path="${CSS.escape(v.path)}"] ${sel}`, home);
    if (el) {
      el.classList.add('hit');
      el.scrollIntoView({ block: 'center' });
    }
  }

  // ------------------------------------------------------------------ marks
  async function mark(keys: string[], viewed: boolean) {
    S.data.state = await client.call('review.mark', { changeSetId: id(), keys, viewed });
    refreshMarks();
  }
  function refreshMarks() {
    for (const b of $$('[data-vkey]', root)) {
      const st = viewedOf(b.dataset.vkey!);
      b.classList.toggle('on', st === 'viewed');
      b.textContent = st === 'viewed' ? 'Viewed' : 'Mark viewed';
    }
    for (const b of $$('[data-vfile]', root)) {
      const done = fileDone(b.dataset.vfile!);
      b.classList.toggle('on', done);
      b.textContent = done ? 'Viewed' : 'Mark file viewed';
    }
    renderHead();
    renderOutline();
  }
  async function markFile(advance: boolean) {
    const keys = segsOf(S.canvas.path).map((s) => s.key);
    if (keys.length) await mark(keys, true);
    if (advance) next(1);
  }

  // ------------------------------------------------------------------ the canvas, kept with the review
  /** False until the kept canvas has been read: an empty page must not be saved over what was kept. */
  let canvasLoaded = false;
  let canvasRefused = false;
  /** The canvas as it was last saved, to tell when it has changed. */
  let canvasSaved = '';

  /** The canvas as a record (raven.canvas): what is saved with the review, and what a shared review carries. */
  function canvasDocument(): Canvas {
    const roots = S.canvas.roots.filter((r) => r.path);
    return {
      format: 'raven.canvas', version: 1, mode: S.canvas.mode,
      ...(S.canvas.path ? { place: S.canvas.path } : {}),
      focus: S.canvas.focus === 'out' ? 'home' : S.canvas.focus,
      roots: roots.map((r) => {
        const unit = r.path === S.canvas.path ? S.canvas.focusKey : r.focusKey;
        return { path: r.path, width: r.width, ...(unit ? { unit } : {}) };
      }),
      panes: roots.flatMap((r) => S.canvas.trails.get(keyOf(r.path)).map((p) => ({ id: p.id, root: r.path, target: p.target, from: p.from, width: p.width, ...(p.section ? { section: p.section } : {}) }))),
    };
  }

  /** Saves the canvas when it differs from what was saved last. */
  async function saveCanvas(): Promise<void> {
    if (!canvasLoaded || !S.data.summary || S.view.done || S.view.error) return;
    const doc = canvasDocument();
    const text = JSON.stringify(doc);
    if (text === canvasSaved) return;
    canvasSaved = text;
    await client.call('canvas.set', { changeSetId: id(), canvas: doc }).catch(() => {
      canvasSaved = '';
    });
  }

  /** Puts the canvas back from its record. Files that are no longer shown in the change are left out, with their side trips. */
  function restoreCanvas(doc: Canvas, shown: Set<string>) {
    const roots = doc.roots.filter((r) => shown.has(r.path));
    if (!roots.length) {
      S.canvas.mode = doc.mode;
      return;
    }
    S.canvas.mode = doc.mode;
    for (const [i, kept] of roots.entries()) {
      // The page starts with one empty root: the first file takes it.
      const first = S.canvas.roots[0];
      const r = i === 0 && S.canvas.roots.length === 1 && first && !first.path ? first : makeRoot(kept.path);
      r.path = kept.path;
      r.width = kept.width;
      r.focusKey = kept.unit ?? '';
      S.canvas.trails.restore(keyOf(kept.path), doc.panes.filter((p) => p.root === kept.path).map((p) => ({ id: p.id, target: p.target, from: p.from, width: p.width, ...(p.section ? { section: p.section } : {}) })));
    }
    const place = rootOf(doc.place ?? '') ?? S.canvas.roots[0]!;
    S.canvas.path = place.path;
    S.canvas.focusKey = place.focusKey;
    home = place.el;
    S.canvas.focus = doc.focus !== 'home' && S.canvas.trails.get(keyOf(place.path)).some((p) => p.id === doc.focus) ? doc.focus : 'home';
    canvasSaved = JSON.stringify(canvasDocument());
  }

  // ------------------------------------------------------------------ moving around
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** The canvas changed in a way worth saving soon. (It is also looked at every little while, for what is not announced.) */
  function savePosition() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveCanvas(), 400);
  }
  const canvasWatch = setInterval(() => void saveCanvas(), 1500);

  /**
   * Makes another open file the current one: your place follows the tree you work in. The file's
   * focused unit and find state come back with it. Returns false when the file is not open.
   */
  function switchRoot(path: string): boolean {
    const to = rootOf(path);
    if (!to || path === S.canvas.path) return false;
    const from = rootOf(S.canvas.path);
    if (from) Object.assign(from, { focusKey: S.canvas.focusKey, find: S.view.find });
    S.canvas.path = path;
    S.canvas.focusKey = to.focusKey;
    S.view.find = to.find;
    S.canvas.focus = 'home';
    home = to.el;
    paintRootTags();
    renderOutline();
    renderTrips();
    savePosition();
    return true;
  }

  /**
   * Goes to a file. One already open on the canvas is returned to, with its tree as it was. Otherwise
   * the file starts a new tree below the others, so an exploration under way stays where it is. A root
   * nothing was opened from has no exploration to keep: it is reused, so walking the files leaves no trail.
   */
  function goFile(path: string, opts: { key?: string; line?: number } = {}) {
    toggleMap(false);
    const changed = path !== S.canvas.path;
    const reopened = changed && switchRoot(path);
    if (changed && !reopened) {
      const cur = rootOf(S.canvas.path);
      if (cur && !S.canvas.trails.get(homeKey()).length) cur.path = path;
      else {
        if (cur) Object.assign(cur, { focusKey: S.canvas.focusKey, find: S.view.find });
        home = makeRoot(path).el;
      }
      S.canvas.path = path;
      S.canvas.focusKey = '';
      S.view.find = { open: S.view.find.open, q: '', hits: [], at: -1 };
    }
    if (opts.key !== undefined) S.canvas.focusKey = opts.key;
    S.canvas.focus = 'home';
    renderOutline();
    renderTrips();
    // A file returned to keeps what it showed and where it was scrolled.
    const shown = reopened ? Promise.resolve() : renderHome(!!opts.key);
    void shown.then(() => {
      if (!opts.key && !reopened) $('.main', home)!.scrollTop = 0;
      if (opts.key && reopened) scrollToSegment(opts.key, false);
      if (opts.line) flash(path, opts.line);
    });
    paintRootTags();
    setFocus('home', { quiet: true });
    const box = S.view.boxes.get(boxKey('home'));
    if (box) setLane(box.lane);
    reveal('home', 'rest');
    const row = $(`.fr[data-file="${CSS.escape(path)}"]`, out);
    row?.scrollIntoView({ block: 'nearest' });
    savePosition();
  }

  function focusSegment(key: string) {
    S.canvas.focusKey = key;
    for (const el of $$('.dl', out)) el.classList.toggle('cur', el.dataset.key === key);
    scrollToSegment(key, true);
    savePosition();
  }

  function scrollToSegment(key: string, smooth: boolean) {
    for (const el of $$('.seg-h', home)) el.classList.toggle('cur', el.dataset.key === key);
    const el = $(`.seg-h[data-key="${CSS.escape(key)}"]`, home);
    if (el) el.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  }

  function flash(path: string, line: number) {
    const el = $(`.fb[data-path="${CSS.escape(path)}"] .ln[data-n="${line}"]`, home);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  function next(d: number) {
    const list = order();
    const i = list.findIndex((f) => f.path === S.canvas.path);
    const f = list[Math.max(0, Math.min(list.length - 1, i + d))];
    if (f && f.path !== S.canvas.path) goFile(f.path);
  }

  function setMode(m: Mode) {
    if (m === S.canvas.mode) return;
    S.canvas.mode = m;
    renderHead();
    renderOutline();
    savePosition();
    toast(`${m === 'outline' ? 'Outline' : 'Files'} view. Same place: ${base(S.canvas.path)}${S.canvas.focusKey ? `, ${S.canvas.focusKey.slice(S.canvas.focusKey.indexOf('#') + 1)}` : ''}.`);
  }

  function toggleHistory() {
    S.view.history = !S.view.history;
    root.classList.toggle('hist', S.view.history);
    renderHead();
    if (S.view.history) for (const block of $$('.fb', root)) { const f = fileOf(block.dataset.path ?? ''); if (f) void decorate(block, f); }
  }

  function toggleScope() {
    S.view.scope = S.view.scope === 'all' ? 'committed' : 'all';
    void load();
  }

  async function override(path: string, value: 'show' | 'skip' | null) {
    await client.call('review.override', { changeSetId: id(), path, value });
    await load();
    toast(value === 'show' ? `${base(path)} is shown for this review only.` : 'Done.');
  }

  // ------------------------------------------------------------------ side trips: the canvas
  /**
   * Lays the canvas out. Pane widths come from the space right of the outline: one column below
   * 1,080 px of it, three from 2,100. Each pane sits a gutter right of the pane it was opened from and
   * spans the lanes of every line that grows from it; a lane is as tall as the view. For the map, the
   * plane is scaled to fit.
   */
  function layout() {
    const vw = strip.clientWidth;
    const vh = Math.max(240, strip.clientHeight);
    const anchored = vw >= ANCHOR_AT;
    const open = anchored ? S.view.outlineOpen : S.view.floatOpen;
    const ow = anchored ? OUTLINE_W : Math.min(320, Math.round(vw * 0.86));
    S.view.inset = anchored && open ? ow : RAIL_W;
    const avail = Math.max(0, vw - S.view.inset);
    const cols = avail >= 2100 ? 3 : avail >= 1080 ? 2 : 1;
    // A column is a gutter and a pane. No pane fills the view: the pane before it keeps a tenth.
    const unit = Math.max(240, Math.floor(avail / cols));
    const widest = Math.round(avail * (1 - PEEK)) - GUT;
    const widthOf = (k: number) => Math.min(widest, (cols === 1 ? unit : Math.round(unit * k)) - GUT);
    strip.style.setProperty('--ow', `${ow}px`);
    strip.style.setProperty('--rail', `${RAIL_W}px`);
    strip.style.setProperty('--vh', `${vh}px`);
    Object.assign(strip.dataset, { cols: String(cols), side: anchored ? 'anchored' : 'floating', out: open ? 'open' : 'closed' });

    const step = vh + LANE_GAP;
    const tall = (span: number) => span * vh + (span - 1) * LANE_GAP;
    // One tree after another down the canvas. In a tree, opening order puts a pane after the pane it was
    // opened from, so its origin is always placed first.
    const boxes = new Map<string, Box>();
    const put = (el: HTMLElement | null | undefined, b: Box) => {
      if (el) Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    };
    const paths: SVGElement[] = [];
    let lanes = 0;
    for (const r of S.canvas.roots) {
      const placed = S.canvas.trails.place(keyOf(r.path));
      const span = placed.get('home')!.span;
      const rootBox: Box = { x: GUT, y: lanes * step, w: widthOf(r.width), h: tall(span), lane: lanes, span };
      boxes.set(`root:${r.path}`, rootBox);
      put(r.el.parentElement, rootBox);
      // A line from each pane to the pane it was opened from, across the gutter on the pane's own lane.
      // A fork's line also runs down the gutter from the trip before it, so forks hang from one spine.
      const before = new Map<string, Box>();
      for (const p of S.canvas.trails.get(keyOf(r.path))) {
        const a = (p.from === 'home' ? rootBox : boxes.get(p.from)) ?? rootBox;
        const at = placed.get(p.id) ?? { lane: 0, span: 1 };
        const b: Box = { x: a.x + a.w + GUT, y: (lanes + at.lane) * step, w: widthOf(p.width), h: tall(at.span), lane: lanes + at.lane, span: at.span };
        boxes.set(p.id, b);
        put(paneEls.get(p.id)?.parentElement, b);
        const prev = before.get(p.from);
        before.set(p.from, b);
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', `M${a.x + a.w} ${b.y + LINK_Y}H${b.x}${prev ? `M${a.x + a.w + GUT / 2} ${prev.y + LINK_Y}V${b.y + LINK_Y}` : ''}`);
        path.dataset.to = p.id;
        paths.push(path);
      }
      lanes += span;
    }
    S.view.boxes = boxes;
    S.view.laneHeight = vh;
    S.view.lanes = lanes;
    S.view.lane = Math.min(S.view.lane, lanes - 1);
    // With no side trip from your place yet, the hint stands where the first one will open.
    const homeBox = boxes.get(boxKey('home')) ?? { x: GUT, y: 0, w: widthOf(1), h: vh, lane: 0, span: 1 };
    const hint: Box = { x: homeBox.x + homeBox.w + GUT, y: homeBox.y, w: widthOf(1), h: vh, lane: homeBox.lane, span: 1 };
    put(ghost, hint);
    const all = ghost.hidden ? [...boxes.values()] : [...boxes.values(), hint];
    const right = Math.max(...all.map((b) => b.x + b.w));
    const height = tall(lanes);
    const width = Math.max(avail, right);
    links.setAttribute('width', String(width));
    links.setAttribute('height', String(height));
    links.replaceChildren(...paths);

    // The map shows the whole tree, centred, never larger than MAP_MAX so it always reads as zoomed out.
    const fit = right + GUT;
    const scale = S.view.map ? Math.max(0.05, Math.min(MAP_MAX, (avail - 2 * MAP_PAD) / fit, (vh - 2 * MAP_PAD) / height)) : 1;
    root.style.setProperty('--scale', String(scale));
    const mapW = Math.max(avail, fit * scale + 2 * MAP_PAD);
    const mapH = Math.max(vh, height * scale + 2 * MAP_PAD);
    Object.assign(plane.style, {
      width: `${width}px`, height: `${height}px`,
      left: S.view.map ? `${Math.round((mapW - fit * scale) / 2)}px` : '0', top: S.view.map ? `${Math.round((mapH - height * scale) / 2)}px` : '0',
      transform: S.view.map ? `scale(${scale})` : '',
    });
    Object.assign(sizer.style, S.view.map ? { width: `${mapW}px`, height: `${mapH}px` } : { width: `${width}px`, height: `${height}px` });
    paintForks();
    paintLinks();
    edges();
  }

  /** A pane's count of the lines of inquiry that start from it, shown once there is more than one. */
  function forksBadge() {
    return h('button.forks.link', { hidden: true, title: 'Lines of inquiry that start at this pane. Opens the map (m)', onclick: () => toggleMap(true) });
  }
  function paintForks() {
    const paint = (el: HTMLElement | undefined, key: string, pid: string) => {
      const badge = el ? $('.forks', el) : null;
      if (!badge) return;
      const n = S.canvas.trails.children(key, pid).length;
      badge.hidden = n < 2;
      badge.textContent = `${n} lines from here`;
    };
    for (const r of S.canvas.roots) {
      paint(r.el, keyOf(r.path), 'home');
      for (const p of S.canvas.trails.get(keyOf(r.path))) paint(paneEls.get(p.id), keyOf(r.path), p.id);
    }
  }

  /** Marks the lines that lead from your place to the focused pane. */
  function paintLinks() {
    const on = new Set(S.canvas.trails.path(homeKey(), S.canvas.focus).map((p) => p.id));
    for (const path of Array.from(links.children) as SVGElement[]) path.classList.toggle('on', on.has(path.dataset.to ?? ''));
  }

  /** Opens or folds the outline. Anchored, the choice is remembered; floating, it lasts until a file is picked. */
  function toggleOutline(open = strip.dataset.out !== 'open') {
    if (open === (strip.dataset.out === 'open')) return;
    if (strip.dataset.side === 'floating') S.view.floatOpen = open;
    else {
      S.view.outlineOpen = open;
      writeOutlinePref(open);
    }
    layout();
    // Pane widths follow the outline: bring the focused pane back to rest.
    reveal(S.canvas.focus, 'rest');
  }

  /** The line of inquiry in view. The trail bar follows it. */
  function setLane(lane: number) {
    if (lane === S.view.lane) return;
    S.view.lane = lane;
    renderJourney();
  }

  function edges() {
    const x = strip.scrollLeft;
    const vw = strip.clientWidth - S.view.inset;
    strip.classList.toggle('scrolled', x > 0);
    for (const c of $$('.journey .chip', head)) {
      const b = S.view.boxes.get(c.dataset.chip!);
      if (!b) continue;
      const seen = Math.min(b.x + b.w, x + vw) - Math.max(b.x, x);
      c.classList.toggle('vis', S.view.map || seen > Math.min(b.w, vw) * 0.5);
      c.classList.toggle('cur', c.dataset.chip === boxKey(S.canvas.focus));
    }
  }

  /**
   * Where a scroll started from here is heading. Opening a pane while another glide is under way ends
   * that glide early, and the browser reports it as a finished scroll: until this one arrives, such a
   * report must not snap the view or change the lane. Input from the reviewer cancels it.
   */
  let goal: { x: number; y: number; until: number } | undefined;
  function scrollCanvas(x: number, y: number, smooth: boolean) {
    goal = smooth ? { x, y, until: performance.now() + 1500 } : undefined;
    strip.scrollTo({ left: x, top: y, behavior: smooth ? 'smooth' : 'auto' });
  }

  /**
   * Where the view rests on a pane: its right edge at the view's edge. That leaves the pane it was
   * opened from in view on its left: all of it where two fit, a tenth of it where one does.
   */
  const restOf = (b: Box) => Math.max(0, b.x + b.w - (strip.clientWidth - S.view.inset));

  /**
   * Brings a pane into view. A pane that spans the lane in view is already on it; otherwise the view
   * goes to the pane's own lane. Sideways, the view moves only when the pane is not wholly in sight
   * ('rest' moves it regardless). The outline is pinned and the map shows everything: both do nothing.
   */
  function reveal(pid: string, how: 'smooth' | 'jump' | 'rest' = 'smooth') {
    const b = S.view.boxes.get(boxKey(pid));
    if (!b || S.view.map) return;
    const lane = covers(b, S.view.lane) ? S.view.lane : b.lane;
    let x = strip.scrollLeft;
    if (how === 'rest' || b.x < x || b.x + b.w > x + strip.clientWidth - S.view.inset) x = restOf(b);
    const y = lane * (S.view.laneHeight + LANE_GAP);
    setLane(lane);
    if (Math.abs(x - strip.scrollLeft) > 0.5 || Math.abs(y - strip.scrollTop) > 0.5) scrollCanvas(x, y, how === 'smooth');
  }

  function setFocus(pid: string, opts: { quiet?: boolean } = {}) {
    // Moving to the outline opens it; moving away closes it when it floats over the panes.
    if (pid === 'out') toggleOutline(true);
    else if (strip.dataset.side === 'floating' && S.view.floatOpen) toggleOutline(false);
    const el = paneEl(pid) ?? home;
    S.canvas.focus = paneEl(pid) ? pid : 'home';
    for (const p of $$('.pane.focus', strip)) p.classList.remove('focus');
    el.classList.add('focus');
    if (!opts.quiet) reveal(S.canvas.focus);
    markOrigins();
    paintLinks();
    edges();
  }

  function markOrigins() {
    for (const e of $$('.id.on, .loc.open', root)) e.classList.remove('on', 'open');
    const p = S.canvas.trails.get(homeKey()).find((x) => x.id === S.canvas.focus);
    const origin = p && paneEl(p.from);
    if (!p || !origin) return;
    if (p.target.kind === 'symbol') {
      const { name, qualifier = '' } = p.target;
      for (const e of $$('.id', origin)) if (e.dataset.name === name && (e.dataset.q ?? '') === qualifier) e.classList.add('on');
    }
    else if (p.target.kind === 'place') {
      const at = `${p.target.path}:${p.target.line}`;
      for (const e of $$('.loc', origin)) if (e.dataset.loc === at) e.classList.add('open');
    }
  }

  function renderTrips() {
    // Side trips of every open file, each knowing its tree.
    treeOf.clear();
    const list: Pane[] = [];
    for (const r of S.canvas.roots) {
      for (const p of S.canvas.trails.get(keyOf(r.path))) {
        treeOf.set(p.id, r.path);
        list.push(p);
      }
    }
    const ids = new Set(list.map((p) => p.id));
    for (const [pid, el] of paneEls) {
      if (ids.has(pid) && el.isConnected) continue;
      el.parentElement?.remove();
      paneEls.delete(pid);
    }
    for (const p of list) {
      if (paneEls.has(p.id)) continue;
      const el = tripPane(p);
      paneEls.set(p.id, el);
      plane.append(h('div.span', null, el));
    }
    ghost.hidden = S.canvas.trails.get(homeKey()).length > 0;
    ghost.firstElementChild!.replaceChildren(
      h('b', { text: 'Side trips open here. ' }),
      'Click any name in the code. Its definition and references open in a pane to the right, and each lookup from there carries the line on. Click a name in an earlier pane to start a new line of inquiry on its own lane below. Press m for a map of every line.');
    if (!paneEl(S.canvas.focus)) S.canvas.focus = 'home';
    layout();
    renderJourney();
  }

  /**
   * In a copy: the panes its reader has just asked for. A copy holds what its author opened, so most
   * of what a reader asks for is not in it; such a pane is taken away again with the reason, rather
   * than left standing empty. The panes the copy came with stay, whatever they hold.
   */
  const asked = new Set<string>();
  function openTrip(target: PaneTarget, originEl: HTMLElement | null, section?: Pane['section']) {
    const from = originEl?.dataset.pane && originEl.dataset.pane !== 'out' ? originEl.dataset.pane : 'home';
    const { pane, existing } = S.canvas.trails.open(homeKey(), target, from, section);
    if (!live && !existing) asked.add(pane.id);
    renderTrips();
    const el = paneEl(pane.id)!;
    if (existing) {
      el.classList.remove('enter');
      void el.offsetWidth;
    }
    el.classList.add('enter');
    setFocus(pane.id);
  }

  /**
   * Closes a side trip. On its own, that one pane: what was opened from it stays, one step in, and
   * hangs from the pane this one was opened from. With `branch` (Shift held), everything opened
   * from it closes too: that line of inquiry from there on, the panes to its right.
   */
  function closeTrip(pid: string, branch = false) {
    const key = keyOf(treeOf.get(pid) ?? S.canvas.path);
    const kept = branch ? [] : S.canvas.trails.children(key, pid);
    const origin = branch ? S.canvas.trails.closeBranch(key, pid) : S.canvas.trails.closeOne(key, pid);
    // Asked before the panes are drawn again: drawing sends a focus whose pane has gone back to your place.
    const focus = S.canvas.focus;
    const stays = focus === 'home' || focus === 'out' || S.canvas.trails.get(homeKey()).some((p) => p.id === focus);
    renderTrips();
    // A pane that stays says where it hangs from now.
    for (const p of kept) {
      const link = $('.pane-h .from', paneEls.get(p.id) ?? root);
      if (link) link.textContent = fromLabel(p);
    }
    // Focus stays where it is when its pane is still there (something closed elsewhere, from the map).
    // When the focused pane went, focus goes to the pane that took its place: the first one opened
    // from it. With none left, to the pane it was opened from.
    setFocus(stays ? focus : kept[0]?.id ?? origin, { quiet: stays });
  }
  /** "from decide": the pane a side trip hangs from, by name. */
  function fromLabel(p: Pane): string {
    const file = treeOf.get(p.id) ?? S.canvas.path;
    const from = S.canvas.trails.get(keyOf(file)).find((x) => x.id === p.from);
    return `from ${from ? label(from.target) : base(file)}`;
  }
  /** Closes the side trips of the current file. Other files' trees stay; the map closes those. */
  function closeAll() {
    S.canvas.trails.closeAll(homeKey());
    toggleMap(false);
    renderTrips();
    goHome();
  }
  function goHome() {
    setFocus('home', { quiet: true });
    const lane = S.view.boxes.get(boxKey('home'))?.lane ?? 0;
    setLane(lane);
    scrollCanvas(0, lane * (S.view.laneHeight + LANE_GAP), true);
  }

  /** On the map: marks a file's whole tree while its close button is hovered. A lone file stays. */
  function doomTree(path: string, on: boolean) {
    if (S.canvas.roots.length > 1) rootOf(path)?.el.parentElement?.classList.toggle('doomed', on);
    for (const p of S.canvas.trails.get(keyOf(path))) paneEls.get(p.id)?.parentElement?.classList.toggle('doomed', on);
  }
  /**
   * On the map: closes a file's tree, and the file with it when other files are open. Your place then
   * moves to the tree before it. The last file stays: it is your place.
   */
  function closeTree(path: string) {
    const n = S.canvas.trails.get(keyOf(path)).length;
    S.canvas.trails.closeAll(keyOf(path));
    const i = S.canvas.roots.findIndex((r) => r.path === path);
    if (S.canvas.roots.length > 1 && i >= 0) {
      const [gone] = S.canvas.roots.splice(i, 1);
      gone!.el.parentElement?.remove();
      if (path === S.canvas.path) {
        const to = S.canvas.roots[Math.max(0, i - 1)]!;
        S.canvas.path = to.path;
        S.canvas.focusKey = to.focusKey;
        S.view.find = to.find;
        home = to.el;
        savePosition();
        renderOutline();
      }
      toast(`Closed ${base(path)}${n ? ` and its ${n} side trip${n === 1 ? '' : 's'}` : ''}.`);
    } else toast(n ? `Closed ${n} side trip${n === 1 ? '' : 's'}. ${base(path)} stays: it is your place.` : `${base(path)} stays: it is your place.`);
    S.canvas.focus = 'home';
    paintRootTags();
    renderTrips();
    setFocus('home', { quiet: true });
  }

  /** The map: the whole canvas scaled to fit. Clicking a pane there returns to it at full size. */
  function toggleMap(on = !S.view.map) {
    if (on === S.view.map) return;
    S.view.map = on;
    root.classList.toggle('map', on);
    layout();
    renderJourney();
    if (on) strip.scrollTo({ left: 0, top: 0 });
    else reveal(S.canvas.focus, 'rest');
  }
  function zoomTo(pid: string) {
    setFocus(pid, { quiet: true });
    toggleMap(false);
  }

  /** On the map: the pane whose close button is under the pointer, and whether Shift is held. */
  let dooming: { pid: string; branch: boolean } | undefined;
  /**
   * On the map: marks what a pane's close button would close, while the pointer is on it. The pane
   * alone; with Shift held, everything opened from it too. Shift pressed or let go changes the marks.
   */
  function doom(pid: string | undefined, branch = false) {
    if (dooming?.pid === pid && dooming?.branch === branch) return;
    if (dooming) for (const p of S.canvas.trails.subtree(treeKey(dooming.pid), dooming.pid)) paneEls.get(p.id)?.parentElement?.classList.remove('doomed');
    dooming = pid === undefined ? undefined : { pid, branch };
    if (pid === undefined) return;
    const going = branch ? S.canvas.trails.subtree(treeKey(pid), pid) : S.canvas.trails.get(treeKey(pid)).filter((p) => p.id === pid);
    for (const p of going) paneEls.get(p.id)?.parentElement?.classList.add('doomed');
  }
  /** On the map: closes a pane, with Shift everything opened from it too, and says how much went. */
  function closeOnMap(pid: string, branch: boolean) {
    const key = treeKey(pid);
    const kept = branch ? 0 : S.canvas.trails.children(key, pid).length;
    const n = branch ? S.canvas.trails.subtree(key, pid).length : 1;
    doom(undefined);
    closeTrip(pid, branch);
    toast(n > 1 ? `Closed ${n} panes: that line of inquiry, from there on.`
      : kept ? `Closed 1 pane. The ${kept === 1 ? 'pane' : `${kept} panes`} opened from it ${kept === 1 ? 'stays' : 'stay'}: hold Shift to close ${kept === 1 ? 'that' : 'those'} too.`
      : 'Closed 1 pane.');
  }

  /** Gives a pane one of the three widths: a side trip, or with none the current file's root. */
  function setWidth(p: Pane | null, width: number) {
    if (p) {
      const w = S.canvas.trails.resize(homeKey(), p.id, width);
      for (const b of $$('.pane-h .wseg button', paneEl(p.id)!)) {
        const on = b.dataset.w === SIZES.find(([v]) => sameSize(v, w))?.[1];
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    } else {
      const r = rootOf(S.canvas.path)!;
      r.width = width;
      renderRootHead(r);
    }
    layout();
    reveal(p?.id ?? 'home', 'rest');
    setFocus(p?.id ?? 'home', { quiet: true });
  }
  /** w: the next of the three widths. */
  function cycleWidth(p: Pane | null) {
    const now = p ? p.width : rootOf(S.canvas.path)!.width;
    setWidth(p, SIZES[(SIZES.findIndex(([v]) => sameSize(v, now)) + 1) % SIZES.length]![0]);
  }
  /** f: the current file as its diff, or whole. */
  function toggleWhole() {
    const r = rootOf(S.canvas.path);
    if (r?.path) void setWhole(r, !wholeOf(r));
  }

  /** h and l: back to the pane this one was opened from, and on to the pane opened from it on the lane in view. */
  function movePane(d: number) {
    if (d < 0) {
      const pane = S.canvas.trails.get(homeKey()).find((p) => p.id === S.canvas.focus);
      setFocus(S.canvas.focus === 'home' ? 'out' : pane?.from ?? 'home');
    } else if (S.canvas.focus === 'out') setFocus('home');
    else {
      const kids = S.canvas.trails.children(homeKey(), S.canvas.focus);
      const next = kids.find((k) => { const b = S.view.boxes.get(k.id); return !!b && covers(b, S.view.lane); }) ?? kids[0];
      if (next) setFocus(next.id);
    }
  }

  /**
   * J and K: the lane below or above, which is the next line of inquiry. Focus goes to the pane on it
   * nearest the focused one. A pane that spans both lanes keeps the focus, and only the view moves.
   */
  function moveLane(d: number) {
    const lane = S.view.lane + d;
    const cur = S.view.boxes.get(boxKey(S.canvas.focus)) ?? S.view.boxes.get(boxKey('home'))!;
    let best: string | undefined;
    for (const [key, b] of S.view.boxes) {
      if (!covers(b, lane)) continue;
      if (!best || Math.abs(b.x - cur.x) < Math.abs(S.view.boxes.get(best)!.x - cur.x)) best = key;
    }
    if (!best) return;
    // The lane may belong to another file's tree: your place moves there with the focus.
    const root = best.startsWith('root:') ? best.slice(5) : undefined;
    switchRoot(root ?? treeOf.get(best) ?? S.canvas.path);
    setLane(lane);
    setFocus(root === undefined ? best : 'home');
  }

  function tripPane(p: Pane): HTMLElement {
    const el = h('section.pane.trip', { data: { pane: p.id }, 'aria-label': `Side trip: ${label(p.target)}` });
    const body = h('div.body', null, h('div.empty', { text: 'Looking it up…' }));
    el.append(h('header.pane-h', null,
      h('span.tag', { text: { symbol: 'name', place: 'place', history: 'history', commit: 'commit' }[p.target.kind] }),
      h('span.ttl2.mono', { title: label(p.target), text: label(p.target) }),
      h('button.from.link', { onclick: () => setFocus(p.from), title: 'Show the pane this was opened from' }, fromLabel(p)),
      forksBadge(),
      h('span.sp'),
      widthGroup(p.width, (w) => setWidth(p, w)),
      h('button.x', { onclick: (e: MouseEvent) => closeTrip(p.id, e.shiftKey), title: CLOSE_HINT, 'aria-label': 'Close this pane' }, '×')),
      body,
      // On the map: a card to click, with a button that closes this pane, and with Shift all that grew from it.
      h('div.shade', { onclick: () => zoomTo(p.id) },
        h('div.shade-lab', { text: label(p.target) }),
        h('button.shade-x', {
          title: CLOSE_HINT, 'aria-label': `Close ${label(p.target)}`,
          onmouseenter: (e: MouseEvent) => doom(p.id, e.shiftKey), onmousemove: (e: MouseEvent) => doom(p.id, e.shiftKey), onmouseleave: () => doom(undefined),
          onclick: (e: MouseEvent) => { e.stopPropagation(); closeOnMap(p.id, e.shiftKey); },
        }, '×')));
    void fillTrip(p, body);
    return el;
  }

  async function fillTrip(p: Pane, body: HTMLElement) {
    try {
      const t = p.target;
      if (t.kind === 'symbol') await fillSymbol(t, body);
      else {
        body.replaceChildren(...(t.kind === 'place' ? await placeBody(t.path, t.line) : t.kind === 'history' ? await historyBody(t) : await commitBody(t)));
        markOrigins();
      }
      // It holds what was asked for: it stays, like the panes the copy came with.
      asked.delete(p.id);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      // In a copy the usual reason is no fault: the reader asks for what its author never opened, and the copy says so.
      if (asked.delete(p.id)) {
        closeTrip(p.id);
        return toast(why);
      }
      body.replaceChildren(h('div.empty', { text: live ? `Could not load this: ${why}` : why }));
    }
  }

  /**
   * A name's pane: the text-search answer at once, then the language server's in its place. A server
   * that is already up answers within a moment, and then only its answer is drawn.
   */
  async function fillSymbol(t: SymbolTarget, body: HTMLElement) {
    const change = id();
    const input = { changeSetId: change, name: t.name, from: { path: t.path, line: t.line, ...(t.side ? { side: t.side } : {}), ...(t.col !== undefined ? { col: t.col } : {}) } };
    const ask = (wait: number): Promise<PreciseAnswer> => client.call('nav.precise', { ...input, wait })
      .catch((err: unknown): PreciseAnswer => ({ status: 'unavailable', note: `The language server could not be asked: ${err instanceof Error ? err.message : String(err)}` }));
    const show = (r: NavResult, asking: Asking) => {
      const top = body.scrollTop;
      body.replaceChildren(...symbolView(t, r, asking));
      body.scrollTop = top;
      markOrigins();
    };
    const first = ask(1500);
    const approx: NavResult = await client.call('nav.lookup', input);
    let answer = await Promise.race([first, new Promise<undefined>((r) => setTimeout(() => r(undefined), 180))]);
    if (!answer) {
      show(approx, { state: 'asking' });
      answer = await first;
    }
    const began = Date.now();
    while (answer.status === 'pending') {
      // The pane was closed, or the review was reloaded: nobody is waiting for this any more.
      if (S.data.summary?.id !== change || !body.isConnected) return;
      if (Date.now() - began > PRECISE_GIVE_UP_MS) {
        answer = { status: 'unavailable', note: `${answer.server ?? 'The language server'} is still reading the project. Look the name up again in a while.` };
        break;
      }
      const tag = $('.tag.asking', body);
      if (tag) tag.textContent = `asking ${answer.server ?? 'the language server'}${answer.note ? `: ${answer.note}` : ''}`;
      answer = await ask(20_000);
    }
    if (S.data.summary?.id !== change) return;
    if (answer.status === 'ready' && answer.result) show(answer.result, { state: 'done' });
    else show(approx, { state: 'none', ...(answer.note ? { note: answer.note } : {}), ...(answer.own ? { own: answer.own } : {}) });
    void watchServers();
  }

  function symbolView(t: SymbolTarget, r: NavResult, asking: Asking): HTMLElement[] {
    const o = r.outside;
    const precise = r.precision === 'precise';
    const out: HTMLElement[] = [];
    const found = r.scope ? `Found by searching the text in ${r.scope}.` : 'Found by searching the text, so same-named symbols elsewhere can appear.';
    out.push(h('div.sy', null,
      h('div.sy-name', { text: label(t) }),
      h('div.sy-tags', null,
        precise ? h('span.tag.good', { text: `precise: ${r.server ?? 'language server'}`, title: 'Answered by the language server for this file' }) : o ? null : h('span.tag.warn', { text: 'approximate: text search' }),
        o ? h(`span.tag${o.certain ? '' : '.warn'}`, { text: o.certain ? 'outside this repository' : 'probably outside this repository' }) : null,
        asking.state === 'asking' ? h('span.tag.asking', { role: 'status', text: 'asking the language server' }) : null,
        o ? null : h('span.tag', { text: `${r.definitions.length} definition${r.definitions.length === 1 ? '' : 's'}` }),
        r.implementations?.length ? h('span.tag', { text: `${r.implementations.length} implementation${r.implementations.length === 1 ? '' : 's'}` }) : null,
        h('span.tag', { text: `${r.references.length}${r.truncated ? '+' : ''} ${o ? (r.references.length === 1 ? 'use here' : 'uses here') : 'references'}` })),
      r.hover?.signature ? h('pre.sig', { 'aria-label': 'Declaration' }, quietLines(languageOfPath(t.path), r.hover.signature.split('\n')).flatMap((line, i) => (i ? ['\n', line] : [line]))) : null,
      r.hover?.doc ? h('p.doc', { text: r.hover.doc }) : null,
      precise
        ? (r.gaps?.length ? h('div.box.info', { text: `${r.server ?? 'The language server'} could not answer part of this. ${r.gaps.join('; ')}` }) : null)
        : asking.state === 'none' && asking.note ? h('div.box.info', null, o ? asking.note : `${found} ${asking.note}`,
            asking.own ? h('div', null, h('button.btn.sm', { onclick: () => openServers() }, 'Decide in Lookups')) : null)
          : o ? null : h('div.box.info', { text: asking.state === 'asking' ? `${found} The language server for this file is being asked, and its answer will replace this one.` : found })));
    if (o) {
      out.push(outsideSection(t, o, r.sameName ?? [], r.outsideSource));
    } else if (r.preview) {
      const d = r.definitions[0]!;
      out.push(h('section.sec', null,
        h('h3', null, 'Definition'),
        locHead(d),
        h('div.pv', null, plainCode(r.preview.path, r.preview.start, r.preview.lines, d.line)),
        moveButton(d.path, d.line)));
    } else {
      out.push(h('section.sec', null, h('h3', null, 'Definition'), h('p.muted', { text: r.scope ? `No definition found in ${r.scope}.` : 'No definition found by text search.' })));
    }
    if (r.definitions.length > 1) {
      out.push(h('section.sec', null, h('h3', null, 'Other definitions', h('span.n', { text: String(r.definitions.length - 1) })), ...r.definitions.slice(1, 30).map(locRow)));
    }
    if (r.implementations?.length) {
      out.push(h('section.sec', null,
        h('h3', { title: 'The types that implement this, or the interface methods that this implements' }, 'Implementations', h('span.n', { text: String(r.implementations.length) })),
        ...locGroups(r.implementations)));
    }
    const sec = h('section.sec', null, h('h3', null, o ? 'Uses in this repository' : 'References', h('span.n', { text: `${r.references.length}${r.truncated ? '+' : ''}` })), ...locGroups(r.references));
    if (!r.references.length) sec.append(h('p.muted', { text: 'No references found.' }));
    out.push(sec);
    return out;
  }

  /** Places in four groups, by what they have to do with the change: what the review changed comes first. */
  function locGroups(all: NavLoc[]): HTMLElement[] {
    const groupsOf: Array<[string, NavLoc[]]> = [
      ['Changed in this review', all.filter((x) => x.changed)],
      ['In changed files, untouched lines', all.filter((x) => !x.changed && x.inChange)],
      ['Not part of this change', all.filter((x) => !x.inChange && !isTest(x.path))],
      ['Tests, not part of this change', all.filter((x) => !x.inChange && isTest(x.path))],
    ];
    return groupsOf.filter(([, locs]) => locs.length).map(([title, locs]) =>
      h(title.startsWith('Tests') ? 'details' : 'div', null, title.startsWith('Tests') ? h('summary', { text: `${title} (${locs.length})` }) : h('h4', null, title, h('span.n', { text: String(locs.length) })), ...locs.slice(0, 60).map(locRow), locs.length > 60 ? h('p.muted.fs', { text: `and ${locs.length - 60} more` }) : null));
  }

  /** A name defined in the standard library or a dependency: where, how that was worked out, its documentation, its source. */
  function outsideSection(t: SymbolTarget, o: NavOutside, sameName: NavLoc[], source?: NavResult['outsideSource']) {
    const lang = languageOfPath(t.path);
    const library = lang === 'go' ? 'the Go standard library' : lang === 'rust' ? 'the Rust standard library' : lang === 'python' ? 'the Python standard library' : 'a Node.js built-in module';
    // A module that already says what it is ("TypeScript's built-in library") needs no more said.
    const where = o.kind === 'dependency' ? ', a dependency' : o.module.endsWith('library') ? '' : `, ${library}`;
    return h('section.sec', null,
      h('h3', null, 'Definition'),
      // via starts with a name from the code ("scanner comes from …"), so it must not be capitalised.
      h('p.lead', { text: `${o.certain ? 'Defined' : 'Probably defined'} in ${o.module}${where}, outside this repository${o.via ? `, because ${o.via}` : ''}.` }),
      o.docs ? h('p.lead', null, h('a.link', { href: o.docs, target: '_blank', rel: 'noopener noreferrer', text: `Documentation for ${o.module}` })) : null,
      source ? h('div.where', null, h('span', { text: `${source.label}:${source.line}` }), h('span.tag', { text: 'on this machine' })) : null,
      source ? h('div.pv', null, quietCode(source.label, source.start, source.lines, source.line)) : null,
      source ? h('p.muted.small', { text: 'This file is outside the repository, so the names in it are not links.' }) : null,
      sameName.length ? h('details', null, h('summary', { text: `Same name in this repository (${sameName.length}), in case it is one of these` }), ...sameName.map(locRow)) : null);
  }

  function locHead(l: NavLoc) {
    return h('div.where', null, h('span', { text: `${l.path}:${l.line}` }), ...locTags(l));
  }
  function locTags(l: NavLoc) {
    const f = fileOf(l.path);
    return [
      l.changed ? h('span.tag.good', { text: 'changed line' }) : l.inChange ? h('span.tag', { text: 'changed file' }) : h('span.tag', { text: 'unchanged file' }),
      l.generated ? h('span.tag.gen', { text: 'generated' }) : null,
      f && f.disposition === 'skipped' ? h('span.tag', { text: 'skipped by rule' }) : null,
    ];
  }
  function locRow(l: NavLoc) {
    return h('button.loc', { data: { loc: `${l.path}:${l.line}` }, onclick: (e: Event) => openTrip({ kind: 'place', path: l.path, line: l.line }, (e.currentTarget as HTMLElement).closest('.pane')) },
      locHead(l), h('span.txt', { text: l.text.trim() }));
  }

  function moveButton(path: string, line: number) {
    const f = fileOf(path);
    if (!f || f.disposition !== 'shown') return null;
    const here = path === S.canvas.path;
    return h('button.btn.sm', { onclick: () => (here ? (setFocus('home'), flash(path, line)) : goFile(path, { line })) }, here ? 'Show it in my place' : 'Move my place to this file');
  }

  // ------------------------------------------------------------------ history of existing code
  function blameOf(path: string): Promise<FileBlame> {
    let b = S.data.blames.get(path);
    if (!b) {
      S.data.blames.set(path, (b = client.call('history.blame', { changeSetId: id(), path })));
      b.catch(() => S.data.blames.delete(path));
    }
    return b;
  }

  /**
   * Fills the history lane of a rendered file: which commit last changed each existing line, named
   * where the commit changes, and a note before each block of removed lines naming the PRs that wrote it.
   */
  async function decorate(block: HTMLElement, f: ChangedFile) {
    if (!S.view.history || block.dataset.decorated) return;
    block.dataset.decorated = '1';
    let b: FileBlame;
    try {
      b = await blameOf(f.path);
    } catch {
      delete block.dataset.decorated;
      return;
    }
    const shaAt = new Map<number, string>();
    for (const r of b.runs) for (let n = r.start; n <= r.end; n++) shaAt.set(n, r.sha);
    let labelled = '';
    let removed: string[] = [];
    let firstRemoved: HTMLElement | undefined;
    const described = new Set<string>();
    const flush = () => {
      if (firstRemoved && removed.length) firstRemoved.before(originNote(removed, b, described));
      removed = [];
      firstRemoved = undefined;
    };
    for (const el of Array.from(block.querySelector('.code')?.children ?? []) as HTMLElement[]) {
      const old = el.classList.contains('ln') ? Number(el.dataset.o || 0) : 0;
      const sha = old ? shaAt.get(old) : undefined;
      const lane = sha ? el.querySelector<HTMLElement>('.lane') : null;
      if (!sha || !lane) {
        flush();
        continue;
      }
      const c = b.commits[sha]!;
      lane.className = `lane ${ageClass(c.time)}`;
      Object.assign(lane.dataset, { sha, label: prLabel(c) });
      lane.title = `${prLabel(c)}, ${ago(c.time)}: ${c.subject}`;
      // Named where the commit changes; the edge colour carries it in between, and hover tells.
      lane.textContent = sha === labelled ? '' : prLabel(c);
      labelled = sha;
      if (el.classList.contains('remove')) {
        firstRemoved ??= el;
        removed.push(sha);
      } else flush();
    }
    flush();
  }

  /**
   * "These removed lines were added in #5922 (14 lines, 3 months ago: add a boundary) and #5923 (2 lines)."
   * A commit already described in this file is only named again: "This removed line was also added in #5922."
   */
  function originNote(shas: string[], b: FileBlame, described: Set<string>): HTMLElement {
    const counts = new Map<string, number>();
    for (const s of shas) counts.set(s, (counts.get(s) ?? 0) + 1);
    const ranked = [...counts].sort((x, y) => y[1] - x[1]);
    const link = (sha: string) => h('button.link', { onclick: (e: Event) => openTrip({ kind: 'commit', sha, label: prLabel(b.commits[sha]!) }, (e.currentTarget as HTMLElement).closest<HTMLElement>('.pane')) }, prLabel(b.commits[sha]!));
    const lead = shas.length === 1 ? 'This removed line was' : 'These removed lines were';
    const known = ranked.every(([sha]) => described.has(sha));
    for (const [sha] of ranked) described.add(sha);
    if (known) {
      const names = ranked.slice(0, 3).flatMap(([sha], i, all) => [i === 0 ? '' : i === all.length - 1 ? ' and ' : ', ', link(sha)]);
      return h('div.origin', null, `${lead} also added in `, ...names, ranked.length > 3 ? ` and ${ranked.length - 3} more` : '', '.');
    }
    const [topSha, topCount] = ranked[0]!;
    const top = b.commits[topSha]!;
    const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`;
    const parts: Array<Node | string> = [`${lead} added in `, link(topSha)];
    parts.push(ranked.length > 1 ? ` (${lines(topCount)}, ${ago(top.time)}: ${plainSubject(top.subject)})` : `, ${ago(top.time)}: ${plainSubject(top.subject)}`);
    const more = ranked.slice(1, 3);
    more.forEach(([sha, n], i) => parts.push(i === more.length - 1 && ranked.length <= 3 ? ' and ' : ', ', link(sha), ` (${lines(n)})`));
    if (ranked.length > 3) parts.push(` and ${ranked.length - 3} more commits`);
    parts.push('.');
    return h('div.origin', null, ...parts);
  }

  async function historyBody(t: Extract<PaneTarget, { kind: 'history' }>): Promise<HTMLElement[]> {
    const r: LineHistory = await client.call('history.lines', { changeSetId: id(), path: t.path, start: t.start, end: t.end });
    const seg = segsOf(t.path).find((s) => s.base?.[0] === t.start && s.base?.[1] === t.end);
    const oldest = r.entries.at(-1);
    const n = r.entries.length;
    const list = h('section.sec', null, h('h3', null, 'Changes, newest first'));
    if (seg) list.append(h('div.hist.cur', null, h('div.hist-h', null, h('b', { text: 'This review' }), h('span.sp'), h('span.mono.a', { text: `+${seg.additions}` }), seg.deletions ? h('span.mono.d', { text: `−${seg.deletions}` }) : null)));
    r.entries.forEach((e, i) => list.append(historyEntry(e, i === n - 1 && !r.truncated)));
    if (!n) list.append(h('p.muted', { text: 'No earlier changes found for these lines.' }));
    if (r.truncated) list.append(h('p.muted', { text: 'Older changes are not shown.' }));
    return [
      h('div.sy', null,
        h('div.sy-name', { text: t.name }),
        h('div.sy-tags', null,
          h('span.tag', { text: `${n}${r.truncated ? '+' : ''} change${n === 1 ? '' : 's'} before this review` }),
          oldest ? h('span.tag', { text: `since ${dateOf(oldest.commit.time)}` }) : null),
        h('p.sub', { text: `Lines ${r.start} to ${r.end} of ${base(r.path)} at the merge base, followed back through edits and renames.` })),
      list,
    ];
  }

  function historyEntry(e: HistoryEntry, oldest: boolean): HTMLElement {
    const c = e.commit;
    const cls = (l: string) => (l.startsWith('@@') ? 'hh' : l[0] === '+' ? 'ha' : l[0] === '-' ? 'hd' : 'hc');
    return h(`div.hist${e.sweeping || e.ignored ? '.folded' : ''}`, null,
      h('div.hist-h', null,
        h('button.link.mono', { onclick: (ev: Event) => openTrip({ kind: 'commit', sha: c.sha, label: prLabel(c) }, (ev.currentTarget as HTMLElement).closest<HTMLElement>('.pane')) }, prLabel(c)),
        h('span.muted.nw', { text: ago(c.time) }),
        h('span.subj', { title: c.subject, text: c.subject }),
        h('span.sp'),
        oldest && e.deletions === 0 ? h('span.tag.good', { text: 'created' }) : null,
        e.sweeping ? h('span.tag', { title: 'A change across very many files, such as a rename', text: `sweeping, ${fmt(e.files)} files` }) : null,
        e.ignored ? h('span.tag', { title: 'Listed in .git-blame-ignore-revs', text: 'ignored revision' }) : null,
        h('span.mono.a', { text: `+${e.additions}` }), e.deletions ? h('span.mono.d', { text: `−${e.deletions}` }) : null),
      h('details', null, h('summary', { text: 'What it changed here' }), h('div.hdiff', null, e.diff.map((l) => h(`div.${cls(l)}`, { text: l })))));
  }

  async function commitBody(t: Extract<PaneTarget, { kind: 'commit' }>): Promise<HTMLElement[]> {
    const c: CommitDetail = await client.call('history.commit', { changeSetId: id(), sha: t.sha });
    const ext = (href: string, text: string) => h('a.link', { href, target: '_blank', rel: 'noopener noreferrer', text });
    const out: HTMLElement[] = [h('div.sy', null,
      h('div.sy-title', { text: c.subject }),
      h('div.sy-tags', null,
        c.pr ? h('span.tag', { text: `#${c.pr}` }) : null,
        h('span.tag', { text: c.sha.slice(0, 10) }),
        h('span.tag', { text: `${dateOf(c.time)}, ${ago(c.time)}` })),
      h('p.sub', null, 'Written by ', h('b', { text: c.author.name }), c.author.email ? ` <${c.author.email}>` : ''),
      c.prUrl || c.url ? h('p.sub', null, c.prUrl ? ext(c.prUrl, `Open #${c.pr} on GitHub`) : null, c.url ? ext(c.url, 'Open the commit on GitHub') : null) : null)];
    const message = c.body ? h('section.sec', null, h('details', { open: c.body.split('\n').length <= 16 }, h('summary', { text: 'Commit message' }), h('div.msg', { text: c.body }))) : null;
    // A squash merge often repeats the pull request's description as its message: show it once.
    if (c.pr) out.push(pullRequestSection(c, (prBody) => { if (message && same(prBody, c.body)) message.remove(); }));
    if (message) out.push(message);
    out.push(h('section.sec', null,
      h('h3', null, 'Files it changed', h('span.n', { text: fmt(c.filesTotal) })),
      ...c.files.slice(0, 60).map((f) => h('div.cf', null, h('span.fn', { title: f.path, text: f.path }), h('span.sp'), h('span.mono.a', { text: `+${f.additions}` }), f.deletions ? h('span.mono.d', { text: `−${f.deletions}` }) : null)),
      c.filesTotal > 60 ? h('p.muted', { text: `and ${fmt(c.filesTotal - 60)} more` }) : null));
    return out;
  }

  /** The pull request's title and description, fetched from GitHub once the pane is open. */
  function pullRequestSection(c: CommitDetail, onBody: (body: string) => void): HTMLElement {
    const title = () => h('h3', null, `Pull request #${c.pr}`);
    const sec = h('section.sec', null, title(), h('p.muted', { text: 'Fetching its description from GitHub…' }));
    const failed = (why: string) => sec.replaceChildren(title(), h('p.muted', { text: `Could not fetch it: ${why}.` }));
    client.call('history.pullRequest', { changeSetId: id(), number: c.pr! }).then(({ pr, unavailable }) => {
      if (!pr) return failed(unavailable ?? 'GitHub gave no answer');
      const body = pr.body.replace(/\r\n/g, '\n').trim();
      sec.replaceChildren(title(),
        h('p.lead', null, h('b', { text: pr.title }), pr.author ? `, opened by @${pr.author}` : '', pr.mergedAt ? `, merged ${pr.mergedAt.slice(0, 10)}` : ''),
        body ? h('div.msg', { text: body }) : h('p.muted', { text: 'It has no description.' }));
      onBody(body);
    }, (err: unknown) => failed(err instanceof Error ? err.message : String(err)));
    return sec;
  }

  async function placeBody(path: string, line: number): Promise<HTMLElement[]> {
    const f = fileOf(path);
    const out: HTMLElement[] = [h('div.sy', null, h('div.where', null, h('span', { text: `${path}:${line}` }), f ? h('span.tag', { text: f.disposition === 'shown' ? 'part of this change' : `skipped: ${describe(f.decidedBy)}` }) : h('span.tag', { text: 'unchanged file' })))];
    if (f && (f.newBlob || f.oldBlob)) {
      const v = await view(path);
      out.push(h('section.sec', null, fileBlock(v, f, { home: false, around: line }), moveButton(path, line)));
      return out;
    }
    const r = await client.call('text.read', { changeSetId: id(), path, ...placeLines(line) });
    const code = plainCode(path, r.start, r.lines, line);
    // What is said about this file: about all of it above the code, about lines under the last of them.
    const said = notesOf(path);
    for (const { q, stop, i } of said) {
      const under = stop.line === undefined ? undefined : code.children[(stop.endLine ?? stop.line) - r.start];
      if (stop.line === undefined) out.push(explEl(q, stop, i));
      else if (under) under.after(explEl(q, stop, i));
    }
    out.push(h('section.sec', null, h('div.pv', null, code), h('p.muted.fs', { text: `Lines ${r.start} to ${r.start + r.lines.length - 1} of ${r.total}. This file is not part of the change; it is shown read-only.` })));
    return out;
  }

  /** Lines with one gutter and live names, for code outside the diff. */
  function plainCode(path: string, start: number, lines: string[], markLine?: number) {
    const toks = highlightLines(languageOfPath(path), lines.join('\n'));
    return h('div.code.one', { data: { path } }, lines.map((text, i) =>
      h(`div.ln.context${markLine === start + i ? '.mark' : ''}`, null, h('span.lane'), h('span.gut', { text: String(start + i) }), h('span.mk'), src(toks[i] ?? [{ text }]))));
  }
  /** Coloured lines whose names are not links: for a declaration as a server prints it, and for files outside the repository. */
  function quietLines(language: string | undefined, lines: string[]): HTMLElement[] {
    const toks = highlightLines(language, lines.join('\n'));
    return lines.map((text, i) => h('span.src', null, (toks[i] ?? [{ text }]).map((t) => (t.cls ? h('span', { class: t.cls, text: t.text }) : t.text))));
  }
  function quietCode(path: string, start: number, lines: string[], markLine?: number) {
    return h('div.code.one.quiet', null, quietLines(languageOfPath(path), lines).map((line, i) =>
      h(`div.ln.context${markLine === start + i ? '.mark' : ''}`, null, h('span.lane'), h('span.gut', { text: String(start + i) }), h('span.mk'), line)));
  }
  const languageOfPath = (path: string) => fileOf(path)?.language ?? ({ go: 'go', ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mts: 'typescript', cts: 'typescript', mjs: 'javascript', cjs: 'javascript', rs: 'rust', py: 'python' } as Record<string, string>)[path.slice(path.lastIndexOf('.') + 1)];

  // ------------------------------------------------------------------ sheets
  let sheet: HTMLElement | null = null;
  function openSheet(title: string, ...content: HTMLElement[]) {
    closeSheet();
    sheet = h('div.scrim', { onclick: (e: Event) => { if (e.target === sheet) closeSheet(); } },
      h('div.sheet', { role: 'dialog', 'aria-label': title }, h('div.sheet-h', null, h('h2', { text: title }), h('span.sp'), h('button.btn.sm', { onclick: closeSheet }, 'Close')), ...content));
    root.append(sheet);
    $<HTMLButtonElement>('.sheet-h .btn', sheet)?.focus();
  }
  function closeSheet() {
    sheet?.remove();
    sheet = null;
    serversSheet = undefined;
    root.focus({ preventScroll: true });
  }

  async function openRules() {
    const s = S.data.summary!;
    const { rules } = await client.call('rules.list', { dir: client.dir });
    const scopeName: Record<string, string> = { mine: 'Yours, this repository', shared: 'Shared (.gitattributes)', global: 'Yours, every repository', review: 'This review' };
    const table = h('table.rt', null, h('tr', null, h('th', { text: 'Pattern' }), h('th', { text: 'Says' }), h('th', { text: 'Where it lives' }), h('th')),
      ...rules.map((r: Rule) => h('tr', null,
        h('td.mono', { text: r.pattern }),
        h('td', null, h(`span.tag${r.attribute === 'review' ? (r.value === 'show' ? '.good' : '.warn') : '.gen'}`, { text: `${r.attribute}${r.value === 'set' ? '' : r.value === 'unset' ? ' (unset)' : `=${r.value}`}` })),
        h('td', null, scopeName[r.scope] ?? r.scope, h('div.muted.mono', { text: `${r.file}:${r.line}` })),
        h('td', null, live && (r.scope === 'mine' || r.scope === 'global') ? h('button.link', { onclick: async () => { await client.call('rules.remove', { dir: client.dir, scope: r.scope as 'mine' | 'global', line: r.line }); closeSheet(); await load(); void openRules(); } }, 'Remove') : null))));
    const pattern = h('input', { type: 'text', placeholder: 'server/gen/**   or   *.snap', 'aria-label': 'Pattern' });
    const value = h('select', { 'aria-label': 'What the rule says' }, h('option', { value: 'skip', text: 'Skip in reviews' }), h('option', { value: 'show', text: 'Always show' }));
    const scope = h('select', { 'aria-label': 'Where the rule lives' }, h('option', { value: 'mine', text: 'Yours, this repository' }), h('option', { value: 'global', text: 'Yours, every repository' }));
    const add = async () => {
      if (!pattern.value.trim()) return void pattern.focus();
      await client.call('rules.add', { dir: client.dir, scope: scope.value as 'mine' | 'global', pattern: pattern.value.trim(), value: value.value as 'show' | 'skip' });
      closeSheet();
      await load();
      toast(`Rule added. Skipped now: ${S.data.summary?.skipped.files ?? 0} files.`);
    };
    openSheet('Rules for generated files',
      h('p', { text: 'Generated files are skipped unless a rule shows them. Rules are git attributes (review=show, review=skip, linguist-generated), so git matches the patterns and the same rules work anywhere.' }),
      h('p.muted', { style: { marginTop: '6px' }, text: `Shared rules are read from the merge base (${s.mergeBase.slice(0, 10)}), so a change cannot hide its own files. Skipped now: ${s.skipped.files} files, ${fmt(s.skipped.additions + s.skipped.deletions)} lines.` }),
      s.rulesDelta.length ? h('div.box.warn', { text: `This change edits .gitattributes. If its edits applied, ${s.rulesDelta.length} files would change: ${s.rulesDelta.slice(0, 5).map((d) => `${base(d.path)} (${d.withChange})`).join(', ')}${s.rulesDelta.length > 5 ? ', …' : ''}.` }) : h('span'),
      h('h3', { text: 'Rules in effect, strongest first' }),
      rules.length ? table : h('p.muted', { text: 'No rules mention review or linguist-generated.' }),
      ...(live ? [
        h('h3', { text: 'Add a rule' }),
        h('div.form', null, pattern, value, scope, h('button.btn.pri', { onclick: () => void add() }, 'Add rule')),
      ] : [h('p.muted', { style: { marginTop: '8px' }, text: 'These are the rules as they applied when this review was shared.' })]),
      h('p.muted', { style: { marginTop: '8px' }, text: 'Your rules go to .git/info/attributes (this repository, every worktree) or your global attributes file. To share one, add the same line to .gitattributes in a pull request; it takes effect once it reaches the base branch.' }),
      h('h3', { text: `Skipped in this change (${skipped().length})` }),
      h('table.rt', null, ...skipped().map((f) => h('tr', null, h('td.mono', { text: f.path }), h('td.muted', { text: describe(f.decidedBy) })))));
  }

  async function openComments() {
    const { markdown, comments } = await client.call('feedback.preview', { changeSetId: id() });
    const all = [...S.data.state.comments].sort((a, b) => Number(a.sent) - Number(b.sent) || a.anchor.path.localeCompare(b.anchor.path) || a.anchor.line - b.anchor.line);
    let agents: AgentChoice[] = [];
    try { agents = await client.agents(); } catch { agents = []; }
    const pick = h('select', { 'aria-label': 'Agent to send to' }, agents.map((a) => h('option', { value: a.id, text: `${a.title} (${a.status})` })));
    const send = async () => {
      const n = await client.send(id(), pick.value);
      S.data.state = await client.call('review.get', { changeSetId: id() });
      closeSheet();
      renderHead();
      void renderHome(false);
      toast(`Sent ${n} comment${n === 1 ? '' : 's'} to the agent.`);
    };
    const list = all.length ? h('div', null, all.map((c) => h('div.cm', null,
      h('div.where', null, h('span', { text: `${c.anchor.path}:${c.anchor.line}${c.anchor.side === 'old' ? ' (removed code)' : ''}` }),
        theirs(c) ? h('span.tag', { text: writer(c) }) : null,
        !live ? (theirs(c) ? null : h('span.tag.good', { text: 'yours' })) : c.sent ? h('span.tag', { text: 'sent' }) : h('span.tag.warn', { text: 'not sent' })),
      c.quote ? h('pre.mono', { style: { margin: '4px 0', whiteSpace: 'pre-wrap', color: 'var(--fg2)' }, text: c.quote }) : null,
      h('div', { text: c.body })))) : h('p', { text: 'No comments yet. Hover a line and press the + beside its number.' });
    const copy = () => void navigator.clipboard?.writeText(markdown).then(() => toast('Copied as Markdown.'), () => toast('Copy is not available here.'));
    if (!live) {
      const n = comments.length;
      return openSheet('Comments', list,
        h('p.muted', { text: n
          ? `Your ${n === 1 ? 'comment is' : `${n} comments are`} kept in this browser. To send ${n === 1 ? 'it' : 'them'} back, save a copy of this file with ${n === 1 ? 'it' : 'them'} in it, or copy ${n === 1 ? 'it' : 'them'} as text.`
          : 'To comment, hover a line and press the + beside its number. Your comments stay in this browser until you save a copy to send back.' }),
        h('div.crow', null,
          h('button.btn.pri', { disabled: !n, onclick: () => { closeSheet(); void shareNow(); } }, n ? `Save a copy with my ${n === 1 ? 'comment' : `${n} comments`}` : 'Save a copy'),
          h('button.btn', { disabled: !n, onclick: copy }, 'Copy as Markdown')));
    }
    const answers = client.answers;
    if (answers) {
      // A command can ask for this review's answer: the comments not sent yet, or approval with none.
      const state = S.host.answer ?? (await answers.state().catch(() => undefined));
      const n = comments.length;
      const who = state?.who ?? 'A command';
      const them = who.charAt(0).toLowerCase() + who.slice(1);
      const waiting = !!state?.waiting;
      let sent = false;
      const answer = async () => {
        if (sent) return;
        sent = true;
        try {
          const result = n ? await answers.send(id()) : { ...(await answers.approve(id())), sent: 0 };
          const what = n ? `${n} comment${n === 1 ? '' : 's'}` : 'approval';
          if (result.closed) {
            return ended(n ? `Sent ${what}` : 'Approved with no comments', n ? `${who} has ${n === 1 ? 'it' : 'them'}, and this review is closed. Your marks are kept for the next one.` : `${who} has been told, and this review is closed.`);
          }
          // The review stays open: more can be read and written, and the next command that asks is shown.
          S.data.state = await client.call('review.get', { changeSetId: id() });
          closeSheet();
          await watchAnswers();
          renderHead();
          void renderHome(false);
          toast(result.delivered ? `${n ? `Sent ${what} to` : 'Approval given to'} ${them}.` : `Your ${what} ${n > 1 ? 'go' : 'goes'} to the next command that asks for this review.`);
        } catch (err) {
          sent = false;
          toast(err instanceof Error ? err.message : String(err));
        }
      };
      const explain = waiting
        ? (n ? `Sending gives ${n === 1 ? 'this comment' : `these ${n} comments`} to ${them}${state?.closes ? ' and ends this review' : ''}. Run the review again to see what was done about ${n === 1 ? 'it' : 'them'}.` : `With no comments to send, your answer is approval. It goes to ${them}${state?.closes ? ' and ends this review' : ''}.`)
        : `No command is asking for this review right now. ${n ? `Your ${n === 1 ? 'comment is' : 'comments are'}` : 'Approval is'} kept as your answer for the next one that does.`;
      const label = n ? `Send ${n} comment${n === 1 ? '' : 's'}${waiting ? '' : ' when asked'}` : `Approve with no comments${waiting ? '' : ' when asked'}`;
      return openSheet('Your answer', list,
        h('p.muted', { text: explain }),
        h('div.crow', null,
          h('button.btn.pri', { onclick: () => void answer() }, label),
          n ? h('button.btn', { onclick: copy }, 'Copy as Markdown') : null));
    }
        openSheet('Comments', list,
      h('div.crow', null,
        agents.length ? pick : h('span.muted', { text: 'No agents in this workspace to send to.' }),
        h('button.btn.pri', { disabled: !comments.length || !agents.length, onclick: () => void send() }, `Send ${comments.length} to the agent`),
        h('button.btn', { disabled: !comments.length, onclick: copy }, 'Copy as Markdown')));
  }

  // ------------------------------------------------------------------ toast, render, events
  let toastEl: HTMLElement | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function toast(text: string) {
    if (S.view.done) return;
    toastEl?.remove();
    toastEl = h('div.toast', { role: 'status', text });
    root.append(toastEl);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl?.remove(), 3800);
  }

  function render() {
    renderHead();
    renderOutline();
    renderTrips();
    for (const r of S.canvas.roots) void renderHome(true, r);
  }

  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const cb = t.closest<HTMLElement>('.cbtn');
    if (cb) return void startComment(cb.closest<HTMLElement>('.ln')!);
    const lane = t.closest<HTMLElement>('.lane[data-sha]');
    if (lane) return void openTrip({ kind: 'commit', sha: lane.dataset.sha!, label: lane.dataset.label ?? '' }, lane.closest<HTMLElement>('.pane'));
    const ident = t.closest<HTMLElement>('.id');
    if (ident) {
      const pane = ident.closest<HTMLElement>('.pane');
      const path = ident.closest<HTMLElement>('[data-path]')?.dataset.path ?? S.canvas.path;
      const row = ident.closest<HTMLElement>('.ln');
      // A removed line has only an old line number; every other line is read at head.
      const side = !row?.dataset.n && row?.dataset.o ? 'old' : 'new';
      const line = Number(row?.dataset.n || row?.dataset.o || row?.querySelector('.gut')?.textContent || 1);
      const { name, col, q } = ident.dataset;
      openTrip({ kind: 'symbol', name: name!, path, line, side, ...(col ? { col: Number(col) } : {}), ...(q ? { qualifier: q } : {}) }, pane);
    }
  };
  /**
   * Keys reach the review while the focus is inside it. A button that is drawn again while it is
   * pressed is gone when its click is over, and the focus with it, to nowhere: the review takes it
   * back, so the keys go on working. Focus that is somewhere else is left where it is.
   */
  function keepKeys() {
    const doc = root.ownerDocument;
    if (!doc.activeElement || doc.activeElement === doc.body) root.focus({ preventScroll: true });
  }
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.defaultPrevented || e.isComposing || t.matches('input,textarea,select')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') return void (sheet ? closeSheet() : strip.dataset.side === 'floating' && S.view.floatOpen ? toggleOutline(false) : S.view.map ? toggleMap(false) : goHome());
    if (sheet) return;
    const pane = S.canvas.trails.get(homeKey()).find((p) => p.id === S.canvas.focus) ?? null;
    const act: Record<string, () => void> = {
      j: () => next(1), k: () => next(-1), h: () => movePane(-1), l: () => movePane(1),
      J: () => moveLane(1), K: () => moveLane(-1), m: () => toggleMap(), Enter: () => toggleMap(false),
      v: () => void markFile(false), t: () => setMode(S.canvas.mode === 'outline' ? 'files' : 'outline'),
      '/': openFind, r: () => void openRules(), w: () => cycleWidth(pane), o: () => toggleOutline(), f: toggleWhole,
      // x closes the pane in focus; with Shift, what was opened from it too. Asked of the Shift key
      // itself, not of the letter's case, so that Caps Lock does not close more than was meant.
      x: () => (pane ? closeTrip(pane.id, e.shiftKey) : undefined), X: () => (pane ? closeTrip(pane.id, e.shiftKey) : undefined),
    };
    const f = act[e.key];
    if (f) { e.preventDefault(); e.stopPropagation(); f(); }
  };
  const onDown = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const pane = t.closest<HTMLElement>('.pane');
    // The tree you touch becomes the current one, before anything in it acts. A close button on the
    // map is no touch: closing a tree elsewhere leaves your place where it is.
    const touched = pane && pane !== out && !t.closest('.shade-x');
    const file = touched ? pane.dataset.root ?? treeOf.get(pane.dataset.pane ?? '') : undefined;
    const switched = file !== undefined && switchRoot(file);
    if (touched && pane.dataset.pane && (switched || pane.dataset.pane !== S.canvas.focus)) setFocus(pane.dataset.pane, { quiet: true });
    if (!t.matches('input,textarea,select')) root.focus({ preventScroll: true });
  };
  // Shift pressed or let go while the pointer is on a close button of the map changes what it would close.
  const onShift = (e: KeyboardEvent) => {
    if (e.key === 'Shift' && dooming) doom(dooming.pid, e.type === 'keydown');
  };
  root.addEventListener('click', onClick);
  root.addEventListener('click', keepKeys);
  root.addEventListener('keydown', onKey);
  root.addEventListener('keydown', onShift);
  root.addEventListener('keyup', onShift);
  root.addEventListener('mousedown', onDown, true);
  strip.addEventListener('scroll', () => requestAnimationFrame(edges), { passive: true });
  // Snapping in JavaScript, not CSS (decision 0001): CSS snapping pulled every wheel notch and small
  // swipe back to the pane it started from. When scrolling ends and the wheel is idle, glide to the
  // nearest lane, and on it to a pane's rest position: the next one in the direction of travel for
  // short moves, the nearest otherwise. A lane is a view tall, so it changes only on a deliberate scroll.
  let rest = { x: 0, y: 0 };
  let lastWheel = 0;
  let snapTimer: ReturnType<typeof setTimeout> | undefined;
  strip.addEventListener('wheel', () => { lastWheel = performance.now(); goal = undefined; }, { passive: true });
  strip.addEventListener('touchstart', () => { goal = undefined; }, { passive: true });
  const snapNow = () => {
    if (S.view.map) return;
    if (goal) {
      const arrived = Math.abs(strip.scrollLeft - goal.x) <= 1 && Math.abs(strip.scrollTop - goal.y) <= 1;
      if (!arrived && performance.now() < goal.until) return;
      goal = undefined;
    }
    const idle = performance.now() - lastWheel;
    if (idle < 160) {
      clearTimeout(snapTimer);
      snapTimer = setTimeout(snapNow, 160 - idle);
      return;
    }
    const x = strip.scrollLeft;
    const y = strip.scrollTop;
    const step = S.view.laneHeight + LANE_GAP;
    const boxes = [...S.view.boxes.values()];
    const lane = Math.max(0, Math.min(S.view.lanes - 1, Math.round(y / step)));
    // Every pane that spans the lane is on it. The view rests with a pane's right edge at its own edge.
    const lefts = [...new Set(boxes.filter((b) => covers(b, lane)).map(restOf))].sort((a, b) => a - b);
    setLane(lane);
    const travel = x - rest.x;
    const width = S.view.boxes.get(boxKey(S.canvas.focus))?.w || strip.clientWidth / 2;
    let tx = lefts.reduce((best, e) => (Math.abs(e - x) < Math.abs(best - x) ? e : best), lefts[0] ?? 0);
    if (Math.abs(travel) > 8 && Math.abs(travel) < width / 2) {
      tx = travel > 0 ? (lefts.find((e) => e >= x - 1) ?? lefts.at(-1) ?? 0) : ([...lefts].reverse().find((e) => e <= x + 1) ?? 0);
    }
    const ty = lane * step;
    if (Math.abs(tx - x) > 1 || Math.abs(ty - y) > 1) strip.scrollTo({ left: tx, top: ty, behavior: 'smooth' });
    else rest = { x, y };
  };
  strip.addEventListener('scrollend', snapNow);
  // A new size moves every pane: lay out again, and keep the focused pane in view.
  const ro = new ResizeObserver(() => {
    layout();
    reveal(S.canvas.focus, 'jump');
  });
  ro.observe(root);
  ro.observe(strip);
  layout();
  render();
  void load();

  return {
    root,
    setTheme,
    reload: load,
    destroy() {
      ro.disconnect();
      clearTimeout(saveTimer);
      clearInterval(canvasWatch);
      // What changed in the last moment is not lost.
      void saveCanvas();
      clearTimeout(snapTimer);
      clearTimeout(notesTimer);
      clearTimeout(toastTimer);
      root.remove();
    },
  };
}
