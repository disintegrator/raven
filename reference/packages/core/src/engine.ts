import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { stat } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  FocusFold, Inquiry, NoteStop, ShownAs, Thread, ThreadOn,
  BaseOption, Canvas, ChangedFile, ChangeSetSummary, ChangeTarget, Comment, CommentAnchor, CommitDetail, FileBlame, FileView, LineHistory, LspServer,
  LspStatus, NavResult, PreciseAnswer, PullRequestInfo, ReviewState, Rule, RuleValue, Segment, Snapshot, Tokens, Totals,
} from '@raven/protocol';
import { isTrusted, loadSettings, type Settings } from './config/config.ts';
import { tildePath } from './config/paths.ts';
import { feedbackMarkdown } from './feedback/markdown.ts';
import { baseOptions } from './git/bases.ts';
import { blobSizes, decodeText, readBlobHead, readBlobs } from './git/blobs.ts';
import { diffFiles, mergeBase, snapshotWorktree, type FileDiff } from './git/changeset.ts';
import { gitText } from './git/exec.ts';
import { blameFile, commitDetail, ignoredRevs, lineHistory, type GitHubHome } from './history/git.ts';
import { githubHome, PullRequests, type GhRun } from './history/github.ts';
import { defaultBaseRef, openRepo, resolveCommit, treeOf, type Repo } from './git/repo.ts';
import { ask } from './lsp/ask.ts';
import { Broker, Unavailable, type BrokerOptions, type RepoPlace } from './lsp/broker.ts';
import type { Session } from './lsp/session.ts';
import { TrustStore } from './lsp/trust.ts';
import { approxLookup, type LookupContext } from './nav/approx.ts';
import { assemblePrecise } from './nav/precise.ts';
import { unsupported } from './platform.ts';
import { makeSnapshot } from './snapshot.ts';
import { highlight } from './syntax/highlight.ts';
import { diagramErrors } from './diagram.ts';
import { planLookup, type LookupPlan } from './nav/plan.ts';
import { projectIndex, type ProjectIndex } from './nav/project.ts';
import { ReviewStore, stateRoot } from './review/store.ts';
import { aboutOf, given, isOpen, replay, sameOn, type ThreadEvent } from './review/threads.ts';
import { buildSegments } from './segments/build.ts';
import { AttrEvaluator, parseAttributesLine, SCOPE_ORDER, toRule } from './triage/attrs.ts';
import { classify, languageOf } from './triage/classify.ts';
import { Triage, type TriageInput } from './triage/triage.ts';

/** Blobs above this size are not parsed: they are reviewed as one unit and only their header is read. */
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const HEADER_BYTES = 16 * 1024;

export interface EngineOptions {
  /** Where review state is kept. Defaults to $XDG_STATE_HOME/raven. */
  stateRoot?: string;
  /** Where fetched pull requests are cached. Defaults to $XDG_CACHE_HOME/raven. */
  cacheRoot?: string;
  /** Runs the gh command; tests replace it. */
  gh?: GhRun;
  /** A commit changing at least this many files is folded in histories as a sweeping change. */
  sweepingFiles?: number;
  /**
   * Settings to use instead of the person's settings file. Tests give them; a host may too. Without
   * this the file is read on first use and again whenever it changes.
   */
  settings?: Settings;
  /** How the language-server broker runs; tests shorten its timers. */
  lsp?: BrokerOptions;
}

/** Blames kept in memory, most recent last; a blame at a fixed commit never changes. */
const MAX_BLAMES = 200;
/** Precise answers kept for each change set, most recent last. */
const MAX_PRECISE = 300;
/** A language server that has not answered a lookup in this long is given up on, for that lookup. */
const PRECISE_TIMEOUT_MS = 5 * 60_000;
/** The longest one call waits for a precise answer; hosts cap calls (Paseo at 30 seconds). */
const MAX_WAIT_MS = 25_000;
/** How often the settings file is checked for changes, at most. */
const SETTINGS_CHECK_MS = 2000;
/** Servers started when a review opens: those serving the most changed files. */
const PREWARM_SERVERS = 3;

/** The names the protocol gives languages, where they differ from this tool's. */
const LSP_LANGUAGE_ID: Record<string, string> = { tsx: 'typescriptreact', jsx: 'javascriptreact', shell: 'shellscript' };

/** The file the person's answers about repositories' own tools are kept in, inside the state folder. */
const TRUST_FILE = 'trusted.json';

interface PreciseEntry {
  promise: Promise<void>;
  result?: NavResult;
  error?: unknown;
  /** The server asked, once it is known. */
  server?: string;
  session?: Session;
}

interface OpenChangeSet {
  repo: Repo;
  target: ChangeTarget;
  summary: ChangeSetSummary;
  diffs: Map<string, FileDiff>;
  texts: Map<string, string | undefined>;
  store: ReviewStore;
  segments?: Segment[];
  /** Go modules and JavaScript packages of the head tree, read on the first lookup. */
  project?: Promise<ProjectIndex>;
  /** Precise answers, running or done, by where the name was clicked. */
  precise?: Map<string, PreciseEntry>;
  /** Every path in the head tree: the files under review, as opposed to what else is in the folder. */
  paths?: Promise<Set<string>>;
  /** The syntax colours of each side of a changed file, worked out the first time it is asked for. */
  tokens?: Map<string, { old?: Tokens | undefined; new?: Tokens | undefined }>;
}

const totals = (files: Array<{ additions: number; deletions: number }>): Totals => ({
  files: files.length,
  additions: files.reduce((n, f) => n + f.additions, 0),
  deletions: files.reduce((n, f) => n + f.deletions, 0),
});

/** The headless review engine. Hosts call it; it knows nothing about any host. */
export class ReviewEngine {
  private readonly sets = new Map<string, OpenChangeSet>();
  private readonly evaluators = new Map<string, AttrEvaluator>();
  private readonly stores = new Map<string, ReviewStore>();
  private readonly blames = new Map<string, Promise<FileBlame>>();
  private readonly homes = new Map<string, Promise<GitHubHome | undefined>>();
  private readonly names = new Map<string, Promise<string | undefined>>();
  private readonly pulls: PullRequests;
  private readonly options: EngineOptions;
  private readonly trust: TrustStore;
  private servers: { broker: Broker; settings: Settings; stamp: string; checked: number } | undefined;
  private loadingServers: Promise<{ broker: Broker; settings: Settings }> | undefined;

  constructor(options: EngineOptions = {}) {
    this.options = options;
    this.pulls = new PullRequests(options.cacheRoot, options.gh);
    this.trust = new TrustStore(join(options.stateRoot ?? stateRoot(), TRUST_FILE));
  }

  private evaluator(repo: Repo): AttrEvaluator {
    let ev = this.evaluators.get(repo.commonDir);
    if (!ev) this.evaluators.set(repo.commonDir, (ev = new AttrEvaluator(repo)));
    return ev;
  }

  private store(repo: Repo, reviewId: string): ReviewStore {
    const key = `${repo.commonDir}\0${reviewId}`;
    let store = this.stores.get(key);
    if (!store) this.stores.set(key, (store = new ReviewStore(repo.commonDir, reviewId, this.options.stateRoot)));
    return store;
  }

  /** A review is named after what is reviewed: the branch, else the commit, else the worktree's branch. */
  private async reviewId(repo: Repo, head: string, worktree: boolean): Promise<string> {
    const branch = (await gitText(['rev-parse', '--abbrev-ref', worktree ? 'HEAD' : head], { cwd: repo.root, okCodes: [128] })).trim();
    const name = branch && branch !== 'HEAD' ? branch : (await resolveCommit(repo, worktree ? 'HEAD' : head)).slice(0, 12);
    return worktree ? `worktree@${name}` : name;
  }

  /**
   * The base to review against: the reviewer's choice for this review while the host still suggests
   * the base it was chosen over, else the host's base, else the default branch. A base that cannot be
   * used (not fetched, or no shared history) is passed over and named in a note.
   */
  private async pickBase(repo: Repo, headCommit: string, refs: Array<string | undefined>) {
    const missed: string[] = [];
    for (const ref of refs) {
      if (!ref || missed.includes(ref)) continue;
      try {
        const sha = await resolveCommit(repo, ref);
        const note = missed.length ? `Could not use ${missed.join(' or ')} as the base, so this review is against ${ref}. Fetch the branch to review against it.` : undefined;
        return { ref, sha, mergeBase: await mergeBase(repo, sha, headCommit), ...(note ? { note } : {}) };
      } catch {
        missed.push(ref);
      }
    }
    throw new Error(missed.length ? `Could not use ${missed.join(' or ')} as the base in ${repo.root}.` : `No base branch found in ${repo.root}. Name one with --base.`);
  }

  async open(target: ChangeTarget): Promise<ChangeSetSummary> {
    // Every host comes through here first: a system raven does not run on is told so by all of them.
    const problem = unsupported();
    if (problem) throw new Error(problem);
    const repo = await openRepo(target.dir);
    const worktree = target.head === 'WORKTREE';
    const head = target.head ?? 'HEAD';
    const headCommit = await resolveCommit(repo, worktree ? 'HEAD' : head);
    const store = this.store(repo, target.reviewId ?? (await this.reviewId(repo, head, worktree)));
    const defaultRef = await defaultBaseRef(repo).catch(() => undefined);
    const choice = await store.chosenBase();
    const chosen = choice && choice.over === (target.base ?? defaultRef) ? choice.ref : undefined;
    const picked = await this.pickBase(repo, headCommit, [chosen, target.base, defaultRef]);
    const { ref: baseRef, sha: baseSha, mergeBase: base } = picked;
    const headTree = worktree ? await snapshotWorktree(repo) : await treeOf(repo, headCommit);
    const overrides = await store.overridesMap();
    const diffs = await diffFiles(repo, base, headTree);
    // Worked out alongside the rest; a failure here only means no other bases are offered.
    const options = baseOptions(repo, {
      headCommit, headTree, head, worktree,
      current: { ref: baseRef, mergeBase: base, total: totals(diffs) },
      ...(target.base ? { requested: { ref: target.base, ...(target.baseReason ? { why: target.baseReason } : {}) } } : {}),
      ...(defaultRef ? { defaultRef } : {}),
    }).catch((): BaseOption[] => []);

    const shas = diffs.filter((d) => !d.binary).flatMap((d) => [d.newBlob, d.oldBlob]).filter((s): s is string => !!s);
    const sizes = await blobSizes(repo, shas);
    const small = shas.filter((s) => (sizes.get(s) ?? Infinity) <= MAX_TEXT_BYTES);
    const texts = new Map<string, string | undefined>();
    for (const [sha, buf] of await readBlobs(repo, small)) texts.set(sha, decodeText(buf));

    const inputs: TriageInput[] = await Promise.all(
      diffs.map(async (d) => {
        const sha = d.newBlob ?? d.oldBlob;
        if (!sha || d.binary) return { path: d.path };
        const text = texts.has(sha) ? texts.get(sha) : decodeText(await readBlobHead(repo, sha, HEADER_BYTES));
        return text === undefined ? { path: d.path } : { path: d.path, head: text.slice(0, HEADER_BYTES) };
      }),
    );
    const triage = new Triage(this.evaluator(repo));
    const decisions = await triage.decide(inputs, base, overrides);
    const touchesAttributes = diffs.some((d) => /(^|\/)\.gitattributes$/.test(d.path) || /(^|\/)\.gitattributes$/.test(d.oldPath ?? ''));
    const rulesDelta = touchesAttributes ? await triage.rulesDelta(inputs, decisions, base, headTree) : [];

    const files: ChangedFile[] = diffs.map((d) => {
      const language = languageOf(d.path);
      return {
        path: d.path,
        ...(d.oldPath !== undefined ? { oldPath: d.oldPath } : {}),
        status: d.status,
        additions: d.additions,
        deletions: d.deletions,
        binary: d.binary,
        ...(d.oldBlob ? { oldBlob: d.oldBlob } : {}),
        ...(d.newBlob ? { newBlob: d.newBlob } : {}),
        ...(language ? { language } : {}),
        class: classify(d.path, d.binary),
        ...decisions.get(d.path)!,
      };
    });
    const id = createHash('sha256').update([repo.commonDir, base, headTree, store.file, [...overrides].join()].join('\0')).digest('hex').slice(0, 16);
    const summary: ChangeSetSummary = {
      // The same wherever the change is looked at: what it starts from and what it ends as.
      key: createHash('sha256').update(`${base}\0${headTree}`).digest('hex').slice(0, 16),
      id, repoRoot: repo.root, baseRef, baseSha, mergeBase: base, head, headSha: worktree ? '' : headCommit, headTree, worktree,
      total: totals(files),
      shown: totals(files.filter((f) => f.disposition === 'shown')),
      skipped: totals(files.filter((f) => f.disposition === 'skipped')),
      files,
      rulesDelta,
      baseOptions: await options,
      ...(picked.note ? { baseNote: picked.note } : {}),
    };
    this.sets.set(id, { repo, target, summary, diffs: new Map(diffs.map((d) => [d.path, d])), texts, store });
    return summary;
  }

  private get(changeSetId: string): OpenChangeSet {
    const set = this.sets.get(changeSetId);
    if (!set) throw new Error(`Unknown change set ${changeSetId}. Open it first.`);
    return set;
  }

  /** What is kept of the review a change set is of. It is that review's also when the change set is replaced, or another opened. */
  kept(changeSetId: string): ReviewStore {
    return this.get(changeSetId).store;
  }

  summary(changeSetId: string): ChangeSetSummary {
    return this.get(changeSetId).summary;
  }

  /** Text of one side of a changed file, when it is small enough to read. */
  text(changeSetId: string, path: string, side: 'new' | 'old'): string | undefined {
    const set = this.get(changeSetId);
    const file = set.summary.files.find((f) => f.path === path);
    const sha = side === 'new' ? file?.newBlob : file?.oldBlob;
    return sha ? set.texts.get(sha) : undefined;
  }

  /** Segments of every shown file, in file order then declaration order. */
  segments(changeSetId: string): Segment[] {
    const set = this.get(changeSetId);
    set.segments ??= set.summary.files
      .filter((f) => f.disposition === 'shown')
      .flatMap((f) => {
        const diff = set.diffs.get(f.path)!;
        const headText = this.text(changeSetId, f.path, 'new');
        const baseText = this.text(changeSetId, f.path, 'old');
        return buildSegments({
          path: f.path,
          ...(f.language ? { language: f.language } : {}),
          added: diff.added,
          removed: diff.removed,
          ...(headText !== undefined ? { headText } : {}),
          ...(baseText !== undefined ? { baseText } : {}),
        });
      });
    return set.segments;
  }

  /** One changed file, ready to draw: both texts, the changed lines and its segments. */
  file(changeSetId: string, path: string): FileView {
    const set = this.get(changeSetId);
    const file = set.summary.files.find((f) => f.path === path);
    const diff = set.diffs.get(path);
    if (!file || !diff) throw new Error(`${path} is not part of this change`);
    const oldText = this.text(changeSetId, path, 'old');
    const newText = this.text(changeSetId, path, 'new');
    const segments = file.disposition === 'shown'
      ? this.segments(changeSetId).filter((s) => s.path === path)
      : buildSegments({ path, ...(file.language ? { language: file.language } : {}), added: diff.added, removed: diff.removed, ...(newText !== undefined ? { headText: newText } : {}), ...(oldText !== undefined ? { baseText: oldText } : {}) });
    // The old side is coloured only when lines of it are shown: removed, or the whole file.
    const known = (set.tokens ??= new Map());
    let tokens = known.get(path);
    if (!tokens) {
      const language = file.language ?? languageOf(path);
      const oldShown = diff.removed.length > 0 || newText === undefined;
      tokens = { new: newText !== undefined ? highlight(language, newText) : undefined, old: oldShown && oldText !== undefined ? highlight(language, oldText) : undefined };
      known.set(path, tokens);
    }
    return {
      path, ...(file.oldPath ? { oldPath: file.oldPath } : {}),
      ...(oldText !== undefined ? { oldText } : {}), ...(newText !== undefined ? { newText } : {}),
      ...(tokens.old ? { oldTokens: tokens.old } : {}), ...(tokens.new ? { newTokens: tokens.new } : {}),
      added: diff.added, removed: diff.removed, segments,
    };
  }

  /** The language a file is in: as the change says, else by its name. */
  private languageIn(set: OpenChangeSet, path: string): string | undefined {
    return set.summary.files.find((f) => f.path === path)?.language ?? languageOf(path);
  }

  /** A lookup's answer with the syntax colours of the code it shows: its preview, a name's source outside the repository, the declaration a server printed. */
  private coloured(set: OpenChangeSet, result: NavResult, from?: { path: string }): NavResult {
    const language = from ? this.languageIn(set, from.path) : undefined;
    const tokens = (lang: string | undefined, lines: readonly string[]) => highlight(lang, lines.join('\n'));
    const preview = result.preview && { ...result.preview, ...withTokens(tokens(this.languageIn(set, result.preview.path), result.preview.lines)) };
    const outsideSource = result.outsideSource && { ...result.outsideSource, ...withTokens(tokens(language, result.outsideSource.lines)) };
    const signature = result.hover?.signature !== undefined ? highlight(language, result.hover.signature) : undefined;
    return {
      ...result,
      ...(preview ? { preview } : {}),
      ...(outsideSource ? { outsideSource } : {}),
      ...(result.hover ? { hover: { ...result.hover, ...(signature ? { signatureTokens: signature } : {}) } } : {}),
    };
  }

  /** The whole text of any file at head (the working tree on disk for worktree reviews). */
  private async headText(set: OpenChangeSet, path: string): Promise<string> {
    if (relative(set.repo.root, join(set.repo.root, path)).startsWith('..')) throw new Error(`${path} is outside the repository`);
    return set.summary.worktree
      ? readFile(join(set.repo.root, path), 'utf8')
      : gitText(['cat-file', 'blob', `${set.summary.headTree}:${path}`], { cwd: set.repo.root });
  }

  /** Lines of any file at head (the working tree on disk for worktree reviews). */
  async read(changeSetId: string, path: string, start: number, end: number): Promise<{ path: string; start: number; lines: string[]; tokens?: Tokens; total: number }> {
    const set = this.get(changeSetId);
    const text = await this.headText(set, path);
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const from = Math.max(1, Math.min(start, lines.length));
    const some = lines.slice(from - 1, Math.max(from, end));
    const tokens = highlight(this.languageIn(set, path), some.join('\n'));
    return { path, start: from, lines: some, ...(tokens ? { tokens } : {}), total: lines.length };
  }

  /**
   * Definitions and references of a name in the head tree, from a text search (approximate). Where
   * the name was clicked narrows the search: the file's imports and what is written in front of the
   * name tell which package a definition can be in, or that it is outside the repository.
   */
  async lookup(changeSetId: string, name: string, from?: { path: string; line?: number; side?: 'old' | 'new'; col?: number }): Promise<NavResult> {
    const set = this.get(changeSetId);
    const files = new Map(set.summary.files.map((f) => [f.path, f]));
    let plan: LookupPlan | undefined;
    if (from?.line) {
      const side = from.side ?? 'new';
      // A changed file's text comes from the change; any other file is the same on both sides.
      const text = files.has(from.path) ? this.text(changeSetId, from.path, side) : await this.headText(set, from.path).catch(() => undefined);
      if (text !== undefined) {
        plan = await planLookup({
          name, path: from.path, text, line: from.line, oldSide: side === 'old',
          ...(from.col !== undefined ? { col: from.col } : {}),
          project: () => (set.project ??= projectIndex(set.repo, set.summary.headTree)),
        });
      }
    }
    return this.coloured(set, await approxLookup(this.navContext(set), name, from, plan), from);
  }

  /** What lookups need to know about a place: whether it is part of the change, and generated. */
  private navContext(set: OpenChangeSet): LookupContext {
    const files = new Map(set.summary.files.map((f) => [f.path, f]));
    return {
      repo: set.repo,
      ...(set.summary.worktree ? {} : { tree: set.summary.headTree }),
      changed: (path, line) => set.diffs.get(path)?.added.some(([a, b]) => line >= a && line <= b) ?? false,
      inChange: (path) => files.has(path),
      generated: (path) => files.get(path)?.generated ?? /(^|\/)gen\/|\.sql\.go$|_gen\.go$|\.pb\.go$/.test(path),
    };
  }

  // ------------------------------------------------------------------ language servers

  /** The person's settings and the broker running under them. The file is read again when it changes. */
  private async lsp(): Promise<{ broker: Broker; settings: Settings }> {
    const now = Date.now();
    const current = this.servers;
    if (current && (this.options.settings || now - current.checked < SETTINGS_CHECK_MS)) return current;
    return (this.loadingServers ??= (async () => {
      try {
        // The broker asks, each time it starts a server, whether the repository's own tools are allowed.
        const options: BrokerOptions = { ...this.options.lsp, allowed: async (repo) => repo.id !== undefined && this.trust.has(repo.id) };
        if (this.options.settings) {
          this.servers = { broker: new Broker(this.options.settings, options), settings: this.options.settings, stamp: '', checked: now };
          return this.servers;
        }
        const peek = current?.settings.file;
        const stamp = async (file: string) => stat(file).then((s) => `${s.mtimeMs}:${s.size}`, () => 'none');
        if (current && peek && (await stamp(peek)) === current.stamp) {
          current.checked = now;
          return current;
        }
        const settings = await loadSettings();
        const next = { broker: current?.broker ?? new Broker(settings, options), settings, stamp: await stamp(settings.file), checked: now };
        if (current) await current.broker.configure(settings);
        this.servers = next;
        return next;
      } finally {
        this.loadingServers = undefined;
      }
    })());
  }

  /**
   * Where a repository lives, for the broker: the worktree under review, the main checkout when that
   * is another folder, and the git directory all its worktrees share, which is what it is known by.
   */
  private place(repo: Repo): RepoPlace {
    // A bare repository has worktrees and no main checkout.
    const main = basename(repo.commonDir) === '.git' ? dirname(repo.commonDir) : undefined;
    return { root: repo.root, homes: [...new Set([repo.root, main ?? repo.commonDir])], id: repo.commonDir, ...(main && main !== repo.root ? { main } : {}) };
  }

  /**
   * Allows a repository's own installed tools to be run, or stops allowing them. Kept for the
   * repository, so it holds in every worktree of it. Returns the repository's main checkout.
   */
  async allowOwnTools(dir: string, allowed: boolean): Promise<{ repository: string }> {
    const repo = await openRepo(dir);
    const place = this.place(repo);
    const repository = place.main ?? place.root;
    if (allowed) await this.trust.allow(repo.commonDir, repository);
    else await this.trust.revoke(repo.commonDir);
    // Every worktree of the repository that has servers here is looked at again.
    const { broker } = await this.lsp();
    const roots = new Set([repo.root, ...[...this.sets.values()].filter((s) => s.repo.commonDir === repo.commonDir).map((s) => s.repo.root)]);
    await Promise.all([...roots].map((root) => broker.reconsider(root, allowed)));
    return { repository: tildePath(repository) };
  }

  /** The repositories whose own tools the person has allowed. */
  async allowedRepositories(): Promise<Array<{ repository: string; at: string }>> {
    return (await this.trust.list()).map((r) => ({ repository: tildePath(r.root), at: r.at }));
  }

  /** The person's answer for the repository under review; then how its servers stand, started anew. */
  async setTrust(changeSetId: string, allowed: boolean): Promise<LspStatus> {
    const set = this.get(changeSetId);
    await this.allowOwnTools(set.repo.root, allowed);
    // Answers that said "not allowed" are asked again.
    set.precise?.clear();
    return this.lspStatus(changeSetId, true);
  }

  /**
   * Why a language server cannot be asked about this change, when it cannot: a server reads the
   * files on disk, so they must be the files under review.
   */
  private async notOnDisk(set: OpenChangeSet): Promise<string | undefined> {
    if (set.summary.worktree) return undefined;
    const head = (await gitText(['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: set.repo.root, okCodes: [1] })).trim();
    if (head === set.summary.headSha) return undefined;
    return `This review is of ${set.summary.head === 'HEAD' ? set.summary.headSha.slice(0, 9) : set.summary.head}, which is not what is checked out in ${tildePath(set.repo.root)}. A language server reads the files in that folder, so lookups here use text search.`;
  }

  /** Every path in the head tree. */
  private treePaths(set: OpenChangeSet): Promise<Set<string>> {
    return (set.paths ??= gitText(['ls-tree', '-r', '-z', '--name-only', set.summary.headTree], { cwd: set.repo.root }).then((out) => new Set(out.split('\0').filter(Boolean))));
  }

  /**
   * The same lookup as `lookup`, answered by a language server. Waits up to waitMs for it; a server
   * that needs longer leaves the answer pending, and asking again picks the same lookup back up.
   */
  async precise(changeSetId: string, name: string, from: { path: string; line?: number; side?: 'old' | 'new'; col?: number }, waitMs = 0): Promise<PreciseAnswer> {
    const set = this.get(changeSetId);
    if (!from.line) return { status: 'unavailable', note: 'A language server needs the place the name was written at.' };
    if (from.side === 'old') return { status: 'unavailable', note: 'This is removed code. A language server reads the code as it is now, so removed lines are looked up by text search.' };
    const where = { path: from.path, line: from.line, ...(from.col !== undefined ? { col: from.col } : {}) };
    const key = [where.path, where.line, where.col ?? '', name].join('\0');
    const entries = (set.precise ??= new Map());
    let entry = entries.get(key);
    if (!entry) {
      const fresh: PreciseEntry = { promise: Promise.resolve() };
      fresh.promise = this.runPrecise(set, changeSetId, name, where, fresh).then((result) => void (fresh.result = result), (err: unknown) => void (fresh.error = err ?? new Error('unknown')));
      entries.set(key, (entry = fresh));
      for (const k of entries.keys()) if (entries.size > MAX_PRECISE) entries.delete(k);
    }
    if (!entry.result && entry.error === undefined && waitMs > 0) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([entry.promise, new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.min(waitMs, MAX_WAIT_MS))))]);
      clearTimeout(timer);
    }
    const server = entry.server ? { server: entry.server } : {};
    if (entry.result) return { status: 'ready', result: this.coloured(set, entry.result, from), ...server };
    if (entry.error !== undefined) {
      // Not kept: the next time the name is looked up, the server is asked afresh.
      entries.delete(key);
      const err = entry.error;
      const note = err instanceof Unavailable ? err.message : `The language server could not answer: ${err instanceof Error ? err.message : String(err)}`;
      const fault = err instanceof Unavailable ? err.fault : true;
      return { status: 'unavailable', note, ...server, ...(err instanceof Unavailable && err.own ? { own: err.own } : {}), ...(fault ? { fault } : {}) };
    }
    const doing = entry.session ? entry.session.busy() : 'Starting';
    return { status: 'pending', ...server, ...(doing ? { note: doing } : {}) };
  }

  private async runPrecise(set: OpenChangeSet, changeSetId: string, name: string, from: { path: string; line: number; col?: number }, entry: PreciseEntry): Promise<NavResult> {
    const { broker } = await this.lsp();
    // Only when a server would be asked: its absence is the more useful thing to say otherwise.
    if (broker.serves(from.path)) {
      const off = await this.notOnDisk(set);
      if (off) throw new Unavailable(off);
    }
    const { session, language, spec } = await broker.acquire(this.place(set.repo), from.path);
    entry.session = session;
    entry.server = session.product ?? spec.name;
    await broker.sync(session, set.repo.root, set.summary.headTree);
    const inChange = set.summary.files.some((f) => f.path === from.path);
    const text = inChange ? this.text(changeSetId, from.path, 'new') : await this.headText(set, from.path).catch(() => undefined);
    if (text === undefined) throw new Unavailable(`${from.path} cannot be read as text, so it is not given to the language server.`);
    const line = text.split('\n')[from.line - 1] ?? '';
    // The column the name starts at, as clicked; found on the line when it was not given or does not fit.
    let col = from.col;
    if (col === undefined || !line.startsWith(name, col)) {
      const found = new RegExp(`(^|[^\\w$])${name.replace(/[$]/g, '\\$&')}(?![\\w$])`).exec(line);
      if (!found) throw new Unavailable(`${name} is not on line ${from.line} of ${from.path} as the file is now.`);
      col = found.index + found[1]!.length;
    }
    const uri = pathToFileURL(join(set.repo.root, from.path)).href;
    session.open(uri, LSP_LANGUAGE_ID[language] ?? language, text);
    const answers = await ask(session, uri, from.line - 1, col, AbortSignal.timeout(PRECISE_TIMEOUT_MS));
    const paths = await this.treePaths(set);
    const result = await assemblePrecise({
      repoRoot: set.repo.root, name, from, answers,
      server: session.product ?? spec.name,
      ctx: this.navContext(set),
      inTree: (path) => paths.has(path),
      // A changed file is read as the change has it. Any other is read from disk: that is what the
      // server read, and a lookup can name hundreds of files.
      readText: async (path) => this.text(changeSetId, path, 'new') ?? readFile(join(set.repo.root, path), 'utf8').catch(() => this.headText(set, path).catch(() => undefined)),
    });
    if (!result) throw new Unavailable(`${session.product ?? spec.name} has nothing on ${name} at this place. It may be written in a comment or in text.`);
    return result;
  }

  /**
   * The language servers for a change: one row for each server that serves its files, as it stands.
   * With start, those serving the most files are started and given a file, so the project is loaded
   * by the time a name is looked up.
   */
  async lspStatus(changeSetId: string, start = false): Promise<LspStatus> {
    const set = this.get(changeSetId);
    const { broker, settings } = await this.lsp();
    const groups = new Map<string, { languages: Set<string>; files: string[] }>();
    for (const f of set.summary.files) {
      if (f.status === 'deleted' || f.binary) continue;
      const served = broker.serves(f.path);
      if (!served) continue;
      let group = groups.get(served.spec.name);
      if (!group) groups.set(served.spec.name, (group = { languages: new Set(), files: [] }));
      group.languages.add(served.language);
      // Hand-written files first: the one given to a server at the start should be one worth loading.
      if (f.disposition === 'shown') group.files.unshift(f.path);
      else group.files.push(f.path);
    }
    const off = settings.lsp.enabled && groups.size ? await this.notOnDisk(set) : undefined;
    const ranked = [...groups].sort(([, a], [, b]) => b.files.length - a.files.length);
    // Rows being started by this call are reported as starting: the broker hears of them a moment later.
    const warming = new Set<string>();
    if (start && settings.lsp.enabled && !off) {
      for (const [name, group] of ranked.slice(0, PREWARM_SERVERS)) {
        warming.add(name);
        void this.warm(set, changeSetId, group.files[0]!).catch(() => {});
      }
    }
    const live = broker.status();
    const here = live.filter((s) => s.folder === set.repo.root || s.folder.startsWith(`${set.repo.root}/`));
    const servers: LspServer[] = [];
    for (const [name, group] of ranked) {
      const base = { name, languages: [...group.languages].sort(), files: group.files.length };
      const rows = here.filter((s) => s.name === name);
      if (!rows.length) servers.push({ ...base, state: !settings.lsp.enabled ? 'off' : warming.has(name) ? 'starting' : 'idle' });
      for (const row of rows) {
        servers.push({
          ...base, state: row.state, folder: relative(set.repo.root, row.folder).split('\\').join('/') || '.',
          ...(row.command ? { command: tildePath(row.command) } : {}),
          ...(row.product ? { product: row.product } : {}),
          ...(row.memory ? { memory: row.memory } : {}),
          ...(row.note ? { note: row.note } : {}),
          ...(row.environment ? { environment: row.environment } : {}),
          ...(row.own ? { own: row.own } : {}),
        });
      }
    }
    return {
      enabled: settings.lsp.enabled,
      ...(off ? { note: off } : {}),
      servers,
      budget: settings.lsp.memoryBytes,
      used: live.reduce((n, s) => n + (s.memory ?? 0), 0),
      settings: { file: tildePath(settings.file), exists: settings.exists, problems: settings.problems },
      trust: await this.trustOf(set.repo, settings),
    };
  }

  /** Whether the repository's own tools may be run, and on whose word. */
  private async trustOf(repo: Repo, settings: Settings): Promise<LspStatus['trust']> {
    const place = this.place(repo);
    const repository = tildePath(place.main ?? place.root);
    if (isTrusted(settings, place.homes)) return { allowed: true, by: 'settings', repository };
    return (await this.trust.has(repo.commonDir)) ? { allowed: true, by: 'choice', repository } : { allowed: false, repository };
  }

  /** Starts the server for a file and gives it the file, which is what makes a server load the project. */
  private async warm(set: OpenChangeSet, changeSetId: string, path: string): Promise<void> {
    const { broker } = await this.lsp();
    const { session, language } = await broker.acquire(this.place(set.repo), path);
    await broker.sync(session, set.repo.root, set.summary.headTree);
    const text = this.text(changeSetId, path, 'new');
    if (text !== undefined) session.open(pathToFileURL(join(set.repo.root, path)).href, LSP_LANGUAGE_ID[language] ?? language, text);
  }

  // ------------------------------------------------------------------ history of existing code

  /** Which commit last changed each line of a changed file at the merge base: the old side of its diff. */
  async blame(changeSetId: string, path: string): Promise<FileBlame> {
    const set = this.get(changeSetId);
    const file = set.summary.files.find((f) => f.path === path);
    const at = set.summary.mergeBase;
    if (!file?.oldBlob || file.binary) return { at, runs: [], commits: {} };
    const key = `${set.repo.commonDir}\0${at}\0${file.oldPath ?? file.path}`;
    let blame = this.blames.get(key);
    if (!blame) {
      blame = blameFile(set.repo, at, file.oldPath ?? file.path);
      this.blames.set(key, blame);
      blame.catch(() => this.blames.delete(key));
      for (const k of this.blames.keys()) if (this.blames.size > MAX_BLAMES) this.blames.delete(k);
    }
    return blame;
  }

  /** The commits that shaped lines start to end of a file at the merge base (a declaration's history). */
  async lineHistory(changeSetId: string, path: string, start: number, end: number): Promise<LineHistory> {
    const set = this.get(changeSetId);
    const file = set.summary.files.find((f) => f.path === path);
    const empty: LineHistory = { path, start, end, entries: [], truncated: false };
    if (file && !file.oldBlob) return empty; // new in this change: no history yet
    const at = set.summary.mergeBase;
    const basePath = file?.oldPath ?? path;
    // git rejects a range past the end of the file; the old text, when known, bounds it.
    const old = this.text(changeSetId, path, 'old');
    const lines = old === undefined ? undefined : old.split('\n').length - (old.endsWith('\n') ? 1 : 0);
    const last = lines ? Math.min(end, Math.max(1, lines)) : end;
    if (start > last) return empty;
    return lineHistory(set.repo, at, basePath, start, last, {
      ignored: await ignoredRevs(set.repo, at),
      ...(this.options.sweepingFiles ? { sweepingFiles: this.options.sweepingFiles } : {}),
    });
  }

  /** One commit: message, author, files, and its GitHub links when the repository is on GitHub. */
  async commit(changeSetId: string, sha: string): Promise<CommitDetail> {
    const set = this.get(changeSetId);
    return commitDetail(set.repo, sha, await this.githubHome(set.repo));
  }

  /** A pull request's title and description, from GitHub through gh, cached on disk. */
  async pullRequest(changeSetId: string, number: number): Promise<{ pr?: PullRequestInfo; unavailable?: string }> {
    const set = this.get(changeSetId);
    const home = await this.githubHome(set.repo);
    if (!home) return { unavailable: 'this repository has no GitHub remote named origin' };
    return this.pulls.get(home, number);
  }

  private githubHome(repo: Repo): Promise<GitHubHome | undefined> {
    let home = this.homes.get(repo.commonDir);
    if (!home) this.homes.set(repo.commonDir, (home = githubHome(repo)));
    return home;
  }

  async reviewState(changeSetId: string): Promise<ReviewState> {
    const set = this.get(changeSetId);
    const me = await this.me(set.repo);
    return { ...(await set.store.state(this.segments(changeSetId))), ...(me ? { me } : {}) };
  }

  /** The name the reviewer's comments are signed with: the one git signs their commits with here. */
  private me(repo: Repo): Promise<string | undefined> {
    let name = this.names.get(repo.commonDir);
    if (!name) {
      name = gitText(['config', 'user.name'], { cwd: repo.root, okCodes: [1] }).then((out) => out.trim() || undefined, () => undefined);
      this.names.set(repo.commonDir, name);
    }
    return name;
  }

  /** Where the reviewer is and went, kept with the review. */
  async canvas(changeSetId: string): Promise<Canvas> {
    return this.get(changeSetId).store.canvas();
  }

  async setCanvas(changeSetId: string, canvas: Canvas): Promise<void> {
    await this.get(changeSetId).store.writeCanvas(canvas);
  }

  /** The whole review as one document to hand to somebody (snapshot.ts). */
  snapshot(changeSetId: string, about: { title?: string; pullRequest?: number } = {}): Promise<Snapshot> {
    return makeSnapshot(this, changeSetId, about);
  }

  /**
   * Takes the comments of a shared review into this one: what a reader wrote in a copy and sent
   * back, or what its author wrote, for a reader who reviews the same change. A comment that is here
   * already is not taken twice (review/store.ts says which are added and which changed). Returns how
   * many were added, how many changed, how many were left alone, and whether the snapshot is of this
   * very change (when it is not, the comments still sit at their file and line).
   */
  async takeIn(changeSetId: string, snapshot: Snapshot): Promise<{ added: number; updated: number; known: number; sameChange: boolean }> {
    const set = this.get(changeSetId);
    const sameChange = snapshot.change.key === set.summary.key;
    // A comment with no name on it is by whoever made the snapshot.
    const by = snapshot.made.by ?? 'The author of the shared review';
    // The code a comment is about is read here when this is the very change it was written on: a
    // file that came from elsewhere is not taken at its word about what the code says.
    const quoteHere = (c: Comment): string => {
      const text = sameChange ? this.text(changeSetId, c.anchor.path, c.anchor.side) : undefined;
      return text === undefined ? c.quote : text.split('\n').slice(c.anchor.line - 1, c.anchor.endLine ?? c.anchor.line).join('\n');
    };
    const comments = snapshot.review.comments.map((c) => ({ ...c, author: c.author ?? by, quote: quoteHere(c) }));
    const { added, updated } = await set.store.takeIn(comments, snapshot.id);
    return { added, updated, known: comments.length - added - updated, sameChange };
  }

  /** The name of whoever reviews here, for a snapshot to say whose review it is. */
  reviewer(changeSetId: string): Promise<string | undefined> {
    return this.me(this.get(changeSetId).repo);
  }

  async mark(changeSetId: string, keys: string[], viewed: boolean): Promise<ReviewState> {
    const wanted = new Set(keys);
    await this.get(changeSetId).store.mark(this.segments(changeSetId).filter((s) => wanted.has(s.key)), viewed);
    return this.reviewState(changeSetId);
  }

  /** Shows or skips one file for this review only, and reopens the change set with it applied. */
  async override(changeSetId: string, path: string, value: 'show' | 'skip' | null): Promise<ChangeSetSummary> {
    const set = this.get(changeSetId);
    await set.store.override(path, value);
    this.sets.delete(changeSetId);
    return this.open(set.target);
  }

  /**
   * Reviews against another base, or the host's again with null, and reopens the change set. The choice
   * is kept for this review while the host suggests the same base; choosing the host's base clears it.
   */
  async setBase(changeSetId: string, ref: string | null): Promise<ChangeSetSummary> {
    const set = this.get(changeSetId);
    if (ref !== null) await resolveCommit(set.repo, ref);
    const hostBase = set.target.base ?? (await defaultBaseRef(set.repo).catch(() => undefined));
    await set.store.setBase(ref === hostBase ? null : ref, hostBase);
    this.sets.delete(changeSetId);
    return this.open(set.target);
  }

  /** The lines a note is about, as the file reads now; undefined when the file or the lines are not there. */
  private async noteLines(set: OpenChangeSet, stop: { path: string; line?: number; endLine?: number }): Promise<string | undefined> {
    const text = await this.headText(set, stop.path).catch(() => undefined);
    if (text === undefined) return undefined;
    if (stop.line === undefined) return '';
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const end = stop.endLine ?? stop.line;
    return stop.line <= lines.length && end <= lines.length ? lines.slice(stop.line - 1, end).join('\n') : undefined;
  }

  /** The lines of inquiry written out for this review. A stop whose lines no longer read as they did is marked. */
  async inquiries(changeSetId: string): Promise<Inquiry[]> {
    const set = this.get(changeSetId);
    const kept = await set.store.inquiries();
    return Promise.all(kept.map(async (inquiry) => ({
      ...inquiry,
      stops: await Promise.all(inquiry.stops.map(async (stop) => {
        const now = await this.noteLines(set, stop);
        return now === undefined || (stop.line !== undefined && now !== stop.quote) ? { ...stop, stale: true } : stop;
      })),
    })));
  }

  /**
   * Writes a line of inquiry out; one of the same title is replaced. Each stop is checked against
   * the repository as it stands, and the first that names a file or lines that are not there is
   * refused by name, so whoever wrote it can put it right.
   */
  async putInquiry(changeSetId: string, input: { title: string; summary?: string | undefined; numbered?: boolean | undefined; author?: string | undefined; stops: Array<{ path: string; line?: number | undefined; endLine?: number | undefined; body: string }> }): Promise<Inquiry> {
    const set = this.get(changeSetId);
    const stops: NoteStop[] = [];
    for (const [i, s] of input.stops.entries()) stops.push(await this.noteStop(set, s, `Stop ${i + 1}`));
    const title = input.title.trim();
    const summary = input.summary?.trim();
    // A diagram that cannot be drawn is refused with the rest, as a stop that is not there is: the
    // writer is told which and why, and nothing is written (decision 0019).
    const broken = summary ? diagramErrors(summary, 'the summary') : undefined;
    if (broken) throw new Error(broken);
    const inquiry: Inquiry = { id: randomUUID().slice(0, 8), title, ...(summary ? { summary } : {}), ...(input.numbered ? { numbered: true } : {}), author: input.author?.trim() || (await this.me(set.repo)) || 'Somebody', at: new Date().toISOString(), stops };
    await set.store.changeInquiries((all) => {
      const at = all.findIndex((q) => q.title === title);
      // Written again, it keeps its place and its name among the others.
      if (at < 0) return [...all, inquiry];
      inquiry.id = all[at]!.id;
      // A note written again at the same place keeps its name too, and so the follow-ups under it
      // (decision 0026). Two notes at one place keep theirs in their order.
      const before = [...all[at]!.stops];
      inquiry.stops = inquiry.stops.map((s) => {
        const k = before.findIndex((b) => b.path === s.path && b.line === s.line && b.endLine === s.endLine);
        return k < 0 ? s : { ...s, id: before.splice(k, 1)[0]!.id };
      });
      return all.map((q, k) => (k === at ? inquiry : q));
    });
    return inquiry;
  }

  /** A stop as it is kept: its place checked against the repository as it stands, and the lines it is about read. */
  private async noteStop(set: OpenChangeSet, s: { path: string; line?: number | undefined; endLine?: number | undefined; body: string }, name: string): Promise<NoteStop> {
    const where = `${name} (${s.path}${s.line ? `:${s.line}` : ''})`;
    if (s.endLine !== undefined && (s.line === undefined || s.endLine < s.line)) throw new Error(`${where}: endLine needs a line, and comes after it.`);
    const stop = { path: s.path.replace(/^\.\//, ''), ...(s.line !== undefined ? { line: s.line } : {}), ...(s.endLine !== undefined && s.endLine !== s.line ? { endLine: s.endLine } : {}) };
    const quote = await this.noteLines(set, stop);
    if (quote === undefined) throw new Error(`${where}: ${(await this.headText(set, stop.path).then(() => true, () => false)) ? 'the file has no such lines' : 'there is no such file in the repository as it stands'}. Paths are from the repository's root.`);
    return { id: randomUUID().slice(0, 8), ...stop, body: s.body.trim(), ...(stop.line !== undefined ? { quote } : {}) };
  }

  /**
   * Adds one note by whoever reviews here, signed with the name git signs their commits with: to
   * the line of inquiry of this id, else to the one of this title, begun when there is none.
   */
  async addNote(changeSetId: string, input: { inquiry?: string; title?: string; stop: { path: string; line?: number | undefined; endLine?: number | undefined; body: string } }): Promise<Inquiry> {
    const set = this.get(changeSetId);
    const author = (await this.me(set.repo)) ?? 'The reviewer';
    const stop = { ...(await this.noteStop(set, input.stop, 'The note')), author };
    const title = input.title?.trim() || 'Notes';
    let out: Inquiry | undefined;
    await set.store.changeInquiries((all) => {
      const at = all.findIndex((q) => (input.inquiry ? q.id === input.inquiry : q.title === title));
      if (input.inquiry && at < 0) throw new Error('That line of inquiry is not in this review any more.');
      out = at < 0
        ? { id: randomUUID().slice(0, 8), title, author, at: new Date().toISOString(), stops: [stop] }
        : { ...all[at]!, at: new Date().toISOString(), stops: [...all[at]!.stops, stop] };
      return at < 0 ? [...all, out] : all.map((q, k) => (k === at ? out! : q));
    });
    return out!;
  }

  /** Removes a line of inquiry, or one note of it; one left with no note goes too. */
  async removeInquiry(changeSetId: string, id: string, stop?: string): Promise<void> {
    await this.get(changeSetId).store.changeInquiries((all) => all.flatMap((q) => {
      if (q.id !== id) return [q];
      const stops = stop ? q.stops.filter((s) => s.id !== stop) : [];
      return stops.length ? [{ ...q, stops }] : [];
    }));
  }

  /**
   * Takes lines of inquiry out of the review, by id, and returns those left. An id that is not one of
   * them refuses the whole call, by name, and nothing is taken out.
   */
  async removeInquiries(changeSetId: string, ids: readonly string[]): Promise<Inquiry[]> {
    let left: Inquiry[] = [];
    await this.get(changeSetId).store.changeInquiries((all) => {
      unknownInquiries(all, ids);
      left = all.filter((q) => !ids.includes(q.id));
      return left;
    });
    return left;
  }

  /**
   * Puts the lines of inquiry in this order, by id: those named first, as named, then the rest as
   * they were. Returns them in their new order. An id that is not one of them, or one named twice,
   * refuses the whole call, and nothing moves.
   */
  async orderInquiries(changeSetId: string, ids: readonly string[]): Promise<Inquiry[]> {
    let ordered: Inquiry[] = [];
    await this.get(changeSetId).store.changeInquiries((all) => {
      unknownInquiries(all, ids);
      const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
      if (twice.length) throw new Error(`Named more than once: ${[...new Set(twice)].join(', ')}. Name each line of inquiry once.`);
      ordered = [...ids.map((id) => all.find((q) => q.id === id)!), ...all.filter((q) => !ids.includes(q.id))];
      return ordered;
    });
    return ordered;
  }

  /**
   * The follow-ups written under this review's notes, and an agent's replies (decision 0026): a
   * thread for each note or line of inquiry, about it as it reads now, or as it read when it was
   * there, saying it has gone.
   */
  async threads(changeSetId: string): Promise<Thread[]> {
    const set = this.get(changeSetId);
    const [events, inquiries] = await Promise.all([set.store.threadEvents(), set.store.inquiries()]);
    return given(replay(events), inquiries);
  }

  /**
   * Writes a follow-up by whoever reviews here, signed with the name git signs their commits with:
   * under the note, or the line of inquiry's panel, that `on` names, or with `id` in place of one no
   * agent has yet. It is a draft until it is asked. A thread takes one at a time: while one waits for
   * its reply, another is refused.
   */
  async writeFollowup(changeSetId: string, input: { on?: ThreadOn | undefined; id?: string | undefined; body: string }): Promise<Thread> {
    const set = this.get(changeSetId);
    const body = input.body.trim();
    if (!body) throw new Error('A follow-up has to say something.');
    const author = (await this.me(set.repo)) ?? 'The reviewer';
    const inquiries = await set.store.inquiries();
    const at = new Date().toISOString();
    let thread = '';
    const events = await set.store.changeThreads((before): ThreadEvent[] => {
      const all = replay(before);
      if (input.id) {
        const t = all.find((x) => x.followups.some((f) => f.id === input.id));
        const f = t?.followups.find((x) => x.id === input.id);
        if (!t || !f) throw new Error('That follow-up is not in this review any more.');
        if (!isOpen(f)) throw new Error('An agent has this follow-up already, so it stays as it was asked. Write another once it has replied.');
        thread = t.id;
        return f.body === body ? [] : [{ t: 'followup', at, id: f.id, thread: t.id, body }];
      }
      if (!input.on) throw new Error('A follow-up is written under a note, or a line of inquiry: say which.');
      const on = input.on;
      const t = all.find((x) => sameOn(x.on, on));
      const last = t?.followups.at(-1);
      if (last && last.state !== 'answered') throw new Error('A follow-up here waits for its reply already. Change that one, or write the next once the reply is in.');
      const id = randomUUID().slice(0, 8);
      // A thread goes on where it is, also when what it hangs from has gone since: it is begun only on a note that is there.
      if (t) {
        thread = t.id;
        return [{ t: 'followup', at, id, thread, body, author }];
      }
      thread = randomUUID().slice(0, 8);
      return [{ t: 'thread', at, id: thread, on, about: aboutOf(inquiries, on) }, { t: 'followup', at, id, thread, body, author }];
    });
    return given(replay(events), inquiries).find((x) => x.id === thread)!;
  }

  /** Takes away a follow-up that no agent has yet. */
  async removeFollowup(changeSetId: string, id: string): Promise<void> {
    await this.get(changeSetId).store.changeThreads((before): ThreadEvent[] => {
      const f = replay(before).flatMap((t) => t.followups).find((x) => x.id === id);
      if (!f) return [];
      if (!isOpen(f)) throw new Error('An agent has this follow-up already, so it stays in the thread.');
      return [{ t: 'followup.remove', at: new Date().toISOString(), id }];
    });
  }

  /**
   * Asks every follow-up not asked yet; or with `ids` those, which may be follow-ups an agent took
   * and never replied to, asked again. An id that names none, or one with a reply, refuses the call.
   * Returns the ids asked: none when there was nothing to ask.
   */
  async askFollowups(changeSetId: string, ids?: readonly string[]): Promise<string[]> {
    let asked: string[] = [];
    await this.get(changeSetId).store.changeThreads((before): ThreadEvent[] => {
      const all = replay(before).flatMap((t) => t.followups);
      if (ids) {
        for (const id of ids) {
          const f = all.find((x) => x.id === id);
          if (!f) throw new Error('That follow-up is not in this review any more.');
          if (f.state === 'answered') throw new Error('That follow-up has its reply: write another to ask more.');
        }
        asked = [...new Set(ids)];
      } else {
        asked = all.filter((f) => f.state === 'draft').map((f) => f.id);
      }
      return asked.length ? [{ t: 'asked', at: new Date().toISOString(), ids: asked }] : [];
    });
    return asked;
  }

  /**
   * The threads of follow-ups asked and not yet taken by an agent: what is handed to the next agent
   * that asks. Each thread holds all that was said in it, up to the follow-up asked.
   */
  async askedThreads(changeSetId: string): Promise<Thread[]> {
    return (await this.threads(changeSetId)).filter((t) => t.followups.some((f) => f.state === 'asked'));
  }

  /** An agent has these follow-ups: they wait for its reply. */
  async takeFollowups(changeSetId: string, ids: readonly string[], by: string): Promise<void> {
    if (!ids.length) return;
    await this.get(changeSetId).store.changeThreads(() => [{ t: 'taken', at: new Date().toISOString(), ids: [...ids], by }]);
  }

  /**
   * An agent's replies to follow-ups, in Markdown, by the follow-ups' ids. Each must be one that was
   * asked and has no reply yet; one that is not refuses the whole call, by name, with the ids that
   * wait for a reply, and nothing is written. So does a reply with a diagram that cannot be drawn.
   * Returns the threads replied in.
   */
  async replyFollowups(changeSetId: string, replies: ReadonlyArray<{ id: string; body: string }>, author = 'An agent'): Promise<Thread[]> {
    const set = this.get(changeSetId);
    const twice = replies.map((r) => r.id).filter((id, i, all) => all.indexOf(id) !== i);
    if (twice.length) throw new Error(`Replied to more than once: ${[...new Set(twice)].join(', ')}. Give each follow-up one reply. Nothing was written.`);
    for (const r of replies) {
      if (!r.body.trim()) throw new Error(`The reply to ${r.id} says nothing. Nothing was written.`);
      const broken = diagramErrors(r.body, `the reply to ${r.id}`);
      if (broken) throw new Error(`${broken}\n\nNothing was written.`);
    }
    const inquiries = await set.store.inquiries();
    const at = new Date().toISOString();
    const events = await set.store.changeThreads((before): ThreadEvent[] => {
      const all = replay(before).flatMap((t) => t.followups);
      const wrong = replies.flatMap(({ id }) => {
        const f = all.find((x) => x.id === id);
        if (!f) return [`${id} is not a follow-up of this review (the user may have taken it away)`];
        if (f.state === 'draft') return [`${id} has not been asked yet`];
        if (f.state === 'answered') return [`${id} has a reply already`];
        return [];
      });
      if (wrong.length) {
        const waiting = all.filter((f) => f.state === 'asked' || f.state === 'taken').map((f) => f.id);
        throw new Error(`${wrong.join('; ')}. ${waiting.length ? `The follow-ups that wait for a reply are ${waiting.join(', ')}.` : 'No follow-up waits for a reply.'} Nothing was written.`);
      }
      return replies.map((r): ThreadEvent => ({ t: 'reply', at, to: r.id, body: r.body.trim(), author }));
    });
    const to = new Set(replies.map((r) => r.id));
    return given(replay(events), inquiries).filter((t) => t.followups.some((f) => to.has(f.id)));
  }

  /**
   * What an agent did to focus this review: its folds, each marked stale when its lines no longer
   * read as they did, and the view a page opens in, the agent's when it asked for one, else the
   * person's settings.
   */
  async focus(changeSetId: string): Promise<{ folds: FocusFold[]; author?: string; at?: string; view: { shown: ShownAs; by: 'agent' | 'settings'; at?: string } }> {
    const set = this.get(changeSetId);
    const kept = await set.store.focus();
    const folds = kept.folds.map((f) => (this.foldLines(changeSetId, f) === f.quote ? f : { ...f, stale: true }));
    const view = kept.view ? { shown: kept.view.shown, by: 'agent' as const, at: kept.view.at } : { shown: (await this.lsp()).settings.review.view, by: 'settings' as const };
    return { folds, ...(kept.author ? { author: kept.author } : {}), ...(kept.at ? { at: kept.at } : {}), view };
  }

  /** The lines a fold is about, as that side of its file reads now; undefined when they are not there. */
  private foldLines(changeSetId: string, f: { path: string; side: 'new' | 'old'; line: number; endLine?: number | undefined }): string | undefined {
    let text: string | undefined;
    try {
      text = this.text(changeSetId, f.path, f.side);
    } catch {
      return undefined;
    }
    if (text === undefined) return undefined;
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const end = f.endLine ?? f.line;
    return end <= lines.length ? lines.slice(f.line - 1, end).join('\n') : undefined;
  }

  /**
   * Folds runs of changed lines away for the Focus view, in place of any folded before. Each is
   * checked: changed lines of one side of a file the review shows, on no other fold, with nothing
   * said about them (a note, a comment), and never every changed line of its file. The first that
   * is not is refused by name, and nothing of the call is kept.
   */
  async putFocus(changeSetId: string, input: { author?: string | undefined; folds: Array<{ path: string; side: 'new' | 'old'; line: number; endLine?: number | undefined; why: string }> }): Promise<{ folds: FocusFold[] }> {
    const set = this.get(changeSetId);
    const inquiries = await this.inquiries(changeSetId);
    const comments = (await set.store.state(this.segments(changeSetId))).comments;
    const taken = new Map<string, Set<number>>();
    const folds: FocusFold[] = [];
    for (const [i, f] of input.folds.entries()) {
      const path = f.path.replace(/^\.\//, '');
      const end = f.endLine ?? f.line;
      const where = `Fold ${i + 1} (${path} ${f.side} ${f.line}${end !== f.line ? `-${end}` : ''})`;
      if (end < f.line) throw new Error(`${where}: end_line comes before line.`);
      const file = set.summary.files.find((x) => x.path === path);
      if (!file || file.disposition === 'skipped') throw new Error(`${where}: the review shows no such file. Folds are for files of the change, by their paths from the repository's root.`);
      const view = this.file(changeSetId, path);
      const changed = f.side === 'new' ? view.added : view.removed;
      const isChanged = (n: number) => changed.some(([a, b]) => n >= a && n <= b) || (f.side === 'new' ? view.oldText === undefined && view.newText !== undefined : view.newText === undefined && view.oldText !== undefined);
      for (let n = f.line; n <= end; n++) {
        if (!isChanged(n)) throw new Error(`${where}: line ${n} is not a ${f.side === 'new' ? 'line the change adds' : 'line the change removes'}. A fold takes changed lines only: describe_review lists them.`);
      }
      const side = taken.get(`${f.side}:${path}`) ?? new Set<number>();
      for (let n = f.line; n <= end; n++) {
        if (side.has(n)) throw new Error(`${where}: line ${n} is on another fold already.`);
        side.add(n);
      }
      taken.set(`${f.side}:${path}`, side);
      if (f.side === 'new') {
        const noted = inquiries.flatMap((q) => q.stops).find((s) => s.path === path && s.line !== undefined && !s.stale && s.line <= end && (s.endLine ?? s.line) >= f.line);
        if (noted) throw new Error(`${where}: there is a note on line ${noted.line}. A place with a note is something to read: it is not folded.`);
      }
      const said = comments.find((c) => c.anchor.path === path && c.anchor.side === f.side && c.anchor.line <= end && (c.anchor.endLine ?? c.anchor.line) >= f.line);
      if (said) throw new Error(`${where}: the reviewer commented on line ${said.anchor.line}. A place with a comment is not folded.`);
      folds.push({ id: randomUUID().slice(0, 8), path, side: f.side, line: f.line, ...(end !== f.line ? { endLine: end } : {}), why: f.why.trim(), quote: this.foldLines(changeSetId, { ...f, path }) ?? '' });
    }
    for (const file of set.summary.files) {
      const folded = (taken.get(`new:${file.path}`)?.size ?? 0) + (taken.get(`old:${file.path}`)?.size ?? 0);
      if (folded && folded >= file.additions + file.deletions) throw new Error(`Folds on ${file.path} take every line it changes. A whole file is left out by a rule the reviewer sets, not by a fold: leave its telling lines unfolded.`);
    }
    const author = input.author?.trim() || 'An agent';
    const at = new Date().toISOString();
    await set.store.changeFocus((focus) => (folds.length ? { ...focus, folds, author, at } : (({ author: _a, at: _t, ...rest }) => ({ ...rest, folds: [] }))(focus)));
    return { folds };
  }

  /** Shows the review in this view on every page open on it, until the reviewer chooses another there. */
  async setFocusView(changeSetId: string, shown: ShownAs): Promise<{ shown: ShownAs; at: string }> {
    const view = { shown, at: new Date().toISOString() };
    await this.get(changeSetId).store.changeFocus((focus) => ({ ...focus, view }));
    return view;
  }

  /** Adds or edits a comment. The quoted code is taken from the change, so it reads even after edits. */
  async upsertComment(changeSetId: string, input: { id?: string; anchor: CommentAnchor; body: string }): Promise<Comment> {
    const text = this.text(changeSetId, input.anchor.path, input.anchor.side);
    const lines = text?.split('\n') ?? [];
    const quote = lines.slice(input.anchor.line - 1, input.anchor.endLine ?? input.anchor.line).join('\n');
    const key = input.anchor.key ?? this.segmentAt(changeSetId, input.anchor)?.key;
    const anchor = { ...input.anchor, ...(key ? { key } : {}) };
    const set = this.get(changeSetId);
    const author = await this.me(set.repo);
    return set.store.upsertComment({ ...(input.id ? { id: input.id } : {}), anchor, body: input.body, quote, ...(author ? { author } : {}) });
  }

  async removeComment(changeSetId: string, id: string): Promise<void> {
    await this.get(changeSetId).store.removeComment(id);
  }

  private segmentAt(changeSetId: string, anchor: CommentAnchor): Segment | undefined {
    const inside = (r: [number, number] | undefined) => !!r && anchor.line >= r[0] && anchor.line <= r[1];
    return this.segments(changeSetId).find((s) => s.path === anchor.path && inside(anchor.side === 'new' ? s.head : s.base));
  }

  /** Unsent comments, rendered for an agent. */
  async feedback(changeSetId: string): Promise<{ markdown: string; comments: Comment[] }> {
    const state = await this.reviewState(changeSetId);
    const comments = state.comments.filter((c) => !c.sent);
    return { markdown: feedbackMarkdown(this.summary(changeSetId), comments, state.me), comments };
  }

  async markSent(changeSetId: string, ids: string[], sink: string): Promise<void> {
    await this.get(changeSetId).store.markSent(ids, sink);
  }

  /** Every rule that mentions review or linguist-generated, strongest scope first. */
  async rules(dir: string, source = 'HEAD'): Promise<Rule[]> {
    const repo = await openRepo(dir);
    const ev = this.evaluator(repo);
    const triage = new Triage(ev);
    const commit = await resolveCommit(repo, source);
    const lines = (await Promise.all(SCOPE_ORDER.map((s) => ev.ruleLines(s, commit)))).flat();
    return lines.flatMap(toRule).map((r) => ({ ...r, file: triage.displayPath(r.file) }));
  }

  /** Appends `<pattern> review=<value>` to the personal attributes file of the scope. */
  async addRule(dir: string, scope: 'mine' | 'global', pattern: string, value: RuleValue): Promise<{ file: string; line: number }> {
    const repo = await openRepo(dir);
    const ev = this.evaluator(repo);
    const file = scope === 'mine' ? await ev.mineAttributesFile() : await ev.globalAttributesFile();
    if (!file) throw new Error('No global attributes file');
    const quoted = /[\s"\\]/.test(pattern) ? `"${pattern.replace(/[\\"]/g, '\\$&')}"` : pattern;
    const existing = existsSync(file) ? await readFile(file, 'utf8') : '';
    const text = `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${quoted} review=${value}\n`;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
    this.forget(repo);
    return { file: new Triage(ev).displayPath(file), line: text.split('\n').length - 1 };
  }

  /** Removes one line from a personal attributes file, only if it is a rule this tool reads. */
  async removeRule(dir: string, scope: 'mine' | 'global', line: number): Promise<{ file: string }> {
    const repo = await openRepo(dir);
    const ev = this.evaluator(repo);
    const file = scope === 'mine' ? await ev.mineAttributesFile() : await ev.globalAttributesFile();
    if (!file || !existsSync(file)) throw new Error('That attributes file does not exist');
    const lines = (await readFile(file, 'utf8')).split('\n');
    if (!parseAttributesLine(lines[line - 1] ?? '')) throw new Error(`Line ${line} of ${file} is not a review or linguist-generated rule`);
    lines.splice(line - 1, 1);
    await writeFile(file, lines.join('\n'));
    this.forget(repo);
    return { file: new Triage(ev).displayPath(file) };
  }

  /** Rules changed: open change sets of this repository must be opened again. */
  private forget(repo: Repo) {
    for (const [id, set] of this.sets) if (set.repo.commonDir === repo.commonDir) this.sets.delete(id);
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.evaluators.values()].map((ev) => ev.dispose()));
    this.evaluators.clear();
    this.sets.clear();
    this.stores.clear();
    this.blames.clear();
    this.homes.clear();
    await this.loadingServers?.catch(() => {});
    await this.servers?.broker.dispose();
    this.servers = undefined;
  }
}

const withTokens = (tokens: Tokens | undefined): { tokens?: Tokens } => (tokens ? { tokens } : {});

/** Refuses ids that name no line of inquiry of the review, saying which, and which there are. */
function unknownInquiries(all: readonly Inquiry[], ids: readonly string[]): void {
  const unknown = ids.filter((id) => !all.some((q) => q.id === id));
  if (!unknown.length) return;
  const there = all.length ? `The review has ${all.map((q) => `${q.id} ("${q.title}")`).join(', ')}.` : 'The review has none.';
  throw new Error(`No line of inquiry has the id ${unknown.join(', ')}. ${there} Nothing was changed.`);
}
