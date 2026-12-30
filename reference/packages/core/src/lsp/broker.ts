// Owns the language servers: which one serves a file, starting it, and keeping the whole set within
// a memory budget. A file's language picks a row of the server table (settings), the row's root
// markers pick the project folder, and one server runs for each row and folder.
//
// What a repository can and cannot decide: its files say which language they are and where its
// projects are. They never say what program runs. Commands come from the person's settings and are
// looked for on their PATH. A repository's own installed tools (a server in node_modules or a
// virtual environment) are used only when the person has allowed them for that repository: by
// answering in a review, or by listing a folder under lsp.trust.
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isTrusted, languageFor, serverFor, type ServerSpec, type Settings } from '../config/config.ts';
import { tildePath } from '../config/paths.ts';
import { gitText } from '../git/exec.ts';
import { processTable, treeMemory, type ProcessRow } from './guard.ts';
import { findCommands, ownToolFolders, projectEnvironment, projectRoot } from './resolve.ts';
import { FILE_CHANGED, FILE_CREATED, FILE_DELETED, Session } from './session.ts';

/** A reason a language server cannot answer, written for the reviewer. Not a fault in the tool. */
export class Unavailable extends Error {
  /**
   * Set when the server is missing only because it is one of the repository's own tools, which have
   * not been allowed: the program's name ("tsc"). Allowing them would make the lookup work.
   */
  readonly own: string | undefined;
  /**
   * Set when a server that should have answered could not: it is not installed, would not start or
   * keeps stopping. Something for the person to put right, where the other reasons are how things are.
   */
  readonly fault: boolean;
  constructor(message: string, own?: string, fault = false) {
    super(message);
    this.name = 'Unavailable';
    this.own = own;
    this.fault = fault;
  }
}

export interface RepoPlace {
  /** The worktree's root: the folder the files under review are in. */
  root: string;
  /** Every place the repository lives, for lsp.trust: the worktree and its main checkout. */
  homes: string[];
  /** What the repository is known by: its git directory, which all of its worktrees share. */
  id?: string;
  /** The main checkout, when the files under review are in another worktree of the repository. */
  main?: string;
}

export interface ServerStatus {
  /** The server's row in the settings: "go". */
  name: string;
  /** The project folder it serves, as a full path. */
  folder: string;
  /** missing: no command of the row is installed. failed: it would not start, kept stopping, or used too much memory. */
  state: 'starting' | 'loading' | 'ready' | 'missing' | 'failed';
  /** The program that runs, as a full path. */
  command?: string;
  /** What the server calls itself: "gopls 0.24.0". */
  product?: string;
  /** Resident memory of the server and what it started, in bytes. */
  memory?: number;
  /** What it is doing while loading, or why it is missing or failed, or a remark about its environment. */
  note?: string;
  /** The tool that gave the project's environment to it, when one did: "mise". */
  environment?: string;
  /** For a missing server: the program found among the repository's own tools, which are not allowed. */
  own?: string;
}

export interface BrokerOptions {
  /** Has the person allowed this repository's own installed tools? Asked each time a server starts. */
  allowed?: (repo: RepoPlace) => Promise<boolean>;
  /** The environment servers start from. Defaults to this process's. */
  env?: Record<string, string | undefined>;
  /** How often memory is measured and idle servers are looked for. */
  tickMs?: number;
  /** Reads the process table; tests replace it. */
  table?: () => Promise<ProcessRow[]>;
  /** How long a server has to answer the first message before the next command is tried. */
  startTimeoutMs?: number;
  /** Servers stay in this process's group: for a host whose own supervisor ends the group (SessionInit). */
  inheritGroup?: boolean;
}

interface Refusal {
  name: string;
  folder: string;
  kind: 'missing' | 'failed';
  reason: string;
  until: number;
  own?: string;
}

/** A missing command is looked for again after this long, so installing one is noticed. */
const MISSING_RETRY_MS = 30_000;
const FAILED_RETRY_MS = 60_000;
/** A server that stops this many times within the window is left alone for the window. */
const CRASH_LIMIT = 3;
const CRASH_WINDOW_MS = 10 * 60_000;
const OVER_BUDGET_RETRY_MS = 30 * 60_000;

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GiB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MiB`;
  return `${Math.max(0, Math.round(bytes / 1024))} KiB`;
}

/** Brokers with servers that must not outlive this process. One hook serves them all. */
const LIVE = new Set<Broker>();
let hooked = false;

export class Broker {
  private settings: Settings;
  private readonly env: Record<string, string | undefined>;
  private readonly tickMs: number;
  private readonly table: () => Promise<ProcessRow[]>;
  private readonly startTimeoutMs: number | undefined;
  private readonly inheritGroup: boolean;
  private readonly allowed: ((repo: RepoPlace) => Promise<boolean>) | undefined;
  private readonly sessions = new Map<string, Session>();
  /** Every server whose process is still there: in use, on its way up, or on its way down. */
  private readonly processes = new Set<Session>();
  private readonly starting = new Map<string, { name: string; folder: string; promise: Promise<Session> }>();
  private readonly refused = new Map<string, Refusal>();
  private readonly crashes = new Map<string, number[]>();
  private readonly remarks = new WeakMap<Session, { note?: string; via?: string }>();
  private timer: NodeJS.Timeout | undefined;
  private ticking = false;
  private disposed = false;

  constructor(settings: Settings, options: BrokerOptions = {}) {
    this.settings = settings;
    this.env = options.env ?? process.env;
    this.tickMs = options.tickMs ?? 5000;
    this.table = options.table ?? processTable;
    this.startTimeoutMs = options.startTimeoutMs;
    this.inheritGroup = options.inheritGroup === true;
    this.allowed = options.allowed;
    LIVE.add(this);
    if (!hooked) {
      hooked = true;
      process.on('exit', () => {
        for (const broker of LIVE) broker.killAll();
      });
    }
  }

  /** Ends every server at once: for when this process is going and there is no time to ask. */
  killAll(): void {
    for (const session of this.processes) session.kill();
  }

  /** New settings: every server stops and starts again, when next asked, under the new ones. */
  async configure(settings: Settings): Promise<void> {
    this.settings = settings;
    this.refused.clear();
    this.crashes.clear();
    await this.stopAll('the settings changed');
  }

  /** The row that serves a file, if any: its language and the server set up for it. */
  serves(path: string): { language: string; spec: ServerSpec } | undefined {
    const language = languageFor(this.settings, path);
    const spec = language ? serverFor(this.settings, language) : undefined;
    return language && spec ? { language, spec } : undefined;
  }

  /**
   * The server for a file, started if it is not running. Rejects with Unavailable, carrying a reason
   * for the reviewer, when there is none: turned off, not set up, not installed, or not starting.
   */
  async acquire(repo: RepoPlace, path: string): Promise<{ session: Session; language: string; spec: ServerSpec }> {
    if (this.disposed) throw new Unavailable('Language servers have been shut down.');
    if (!this.settings.lsp.enabled) throw new Unavailable('Language servers are turned off in the settings.');
    const served = this.serves(path);
    if (!served) {
      const language = languageFor(this.settings, path);
      throw new Unavailable(language ? `No language server is set up for ${language} files.` : 'No language server is set up for this kind of file.');
    }
    const { language, spec } = served;
    const fileDir = dirname(join(repo.root, path));
    const folder = await projectRoot(repo.root, fileDir, spec.roots);
    const key = `${spec.name}\0${folder}`;
    const live = this.sessions.get(key);
    if (live?.running) return { session: live, language, spec };
    const refusal = this.refused.get(key);
    if (refusal) {
      if (refusal.until > Date.now()) throw new Unavailable(refusal.reason, refusal.own, !refusal.own);
      this.refused.delete(key);
    }
    let start = this.starting.get(key);
    if (!start) {
      start = { name: spec.name, folder, promise: this.start(key, spec, folder, repo, fileDir).finally(() => this.starting.delete(key)) };
      this.starting.set(key, start);
    }
    return { session: await start.promise, language, spec };
  }

  private refuse(key: string, spec: ServerSpec, folder: string, kind: Refusal['kind'], reason: string, forMs: number, own?: string): Unavailable {
    this.refused.set(key, { name: spec.name, folder, kind, reason, until: Date.now() + forMs, ...(own ? { own } : {}) });
    return new Unavailable(reason, own, !own);
  }

  /**
   * The person's answer about a repository's own tools changed. Servers that were missing there are
   * looked for again at the next lookup. When the tools are no longer allowed, servers that came
   * from among them are stopped.
   */
  async reconsider(repoRoot: string, allowed: boolean): Promise<void> {
    const inside = (folder: string) => folder === repoRoot || folder.startsWith(`${repoRoot}/`);
    for (const [key, refusal] of this.refused) if (refusal.kind === 'missing' && inside(refusal.folder)) this.refused.delete(key);
    if (allowed) return;
    const own = [...this.sessions].filter(([, s]) => s.command.from === 'project' && inside(s.folder));
    await Promise.all(own.map(([key]) => this.stopSession(key, "this repository's own tools are no longer allowed")));
  }

  private async start(key: string, spec: ServerSpec, folder: string, repo: RepoPlace, fileDir: string): Promise<Session> {
    const environment = await projectEnvironment(folder, this.settings.lsp.environment, this.env);
    const env = { ...environment.env, ...spec.env };
    const trusted = isTrusted(this.settings, repo.homes) || (await this.allowed?.(repo)) === true;
    // The repository's own tools, nearest first. From the file's folder up: in a workspace of
    // packages a server may be installed in the package the file is in. Then the same folders of
    // the main checkout: a new worktree often has nothing installed yet, and it is the same
    // repository, covered by the same answer.
    const bins = [
      ...ownToolFolders(repo.root, fileDir),
      ...(repo.main && repo.main !== repo.root ? ownToolFolders(repo.main, join(repo.main, relative(repo.root, fileDir))) : []),
    ];
    const found = await findCommands(spec.commands, { pathVar: env.PATH, projectBins: trusted ? bins : [] });
    const names = [...new Set(spec.commands.map((c) => basename(c[0]!)))];
    const file = tildePath(this.settings.file);
    if (!found.length) {
      const local = trusted ? [] : await findCommands(spec.commands, { pathVar: undefined, projectBins: bins });
      const own = local[0] ? basename(local[0].bin) : undefined;
      const hint = own
        ? ` This repository has its own ${own} installed, which is not run until you allow this repository's own tools: in Lookups in the review, or with the trust command.`
        : ` Install ${names.length > 1 ? 'one of them' : 'it'}, or give a full path as command under [lsp.servers.${spec.name}] in ${file}.`;
      throw this.refuse(key, spec, folder, 'missing', `${names.join(' and ')} ${names.length > 1 ? 'were' : 'was'} not found on the PATH.${hint}${environment.note ? ` (${environment.note})` : ''}`, MISSING_RETRY_MS, own);
    }
    const failures: string[] = [];
    for (const command of found) {
      if (this.disposed) throw new Unavailable('Language servers have been shut down.');
      const session = new Session({ name: spec.name, command, folder, env, ...(spec.options ? { options: spec.options } : {}), ...(spec.settings ? { settings: spec.settings } : {}), ...(this.startTimeoutMs ? { startTimeoutMs: this.startTimeoutMs } : {}), ...(this.inheritGroup ? { inheritGroup: true } : {}) });
      this.processes.add(session);
      void session.gone.then(() => this.processes.delete(session));
      session.onEnd = (reason) => this.ended(key, spec, session, reason);
      try {
        await session.started;
      } catch (err) {
        failures.push(`${command.command.join(' ')}: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (!session.running) {
        failures.push(`${command.command.join(' ')}: ${session.ended}`);
        continue;
      }
      this.sessions.set(key, session);
      this.refused.delete(key);
      this.remarks.set(session, { ...(environment.note ? { note: environment.note } : {}), ...(environment.via ? { via: environment.via } : {}) });
      this.timer ??= setInterval(() => void this.tick(), this.tickMs).unref();
      return session;
    }
    throw this.refuse(key, spec, folder, 'failed', `The ${spec.name} language server did not start. ${failures.join('; ')}`, FAILED_RETRY_MS);
  }

  /** A server stopped without being asked to. One that keeps stopping is left alone for a while. */
  private ended(key: string, spec: ServerSpec, session: Session, reason: string): void {
    if (this.sessions.get(key) !== session) return; // stopped on purpose, or never taken into use
    this.sessions.delete(key);
    const now = Date.now();
    const times = [...(this.crashes.get(key) ?? []), now].filter((t) => now - t < CRASH_WINDOW_MS);
    this.crashes.set(key, times);
    if (times.length >= CRASH_LIMIT) {
      this.refuse(key, spec, session.folder, 'failed', `The ${spec.name} language server stopped ${times.length} times in ${CRASH_WINDOW_MS / 60_000} minutes and is left stopped for now. The last time: ${reason}`, CRASH_WINDOW_MS);
      this.crashes.delete(key);
    }
  }

  private async stopSession(key: string, reason: string): Promise<void> {
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    await session.stop(reason);
  }

  private async stopAll(reason: string): Promise<void> {
    const starting = [...this.starting.values()].map((s) => s.promise.then((session) => session, () => undefined));
    await Promise.all([...this.sessions.keys()].map((key) => this.stopSession(key, reason)));
    // Servers that were on their way up when this was called have arrived by now: stop those too.
    await Promise.all(starting);
    await Promise.all([...this.sessions.keys()].map((key) => this.stopSession(key, reason)));
    if (!this.sessions.size && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * Measures memory and stops what should not keep running: a server over the budget on its own, the
   * least recently used ones while all together are over it, and those nobody has asked for a while.
   */
  async tick(): Promise<void> {
    if (this.ticking || this.disposed) return;
    this.ticking = true;
    try {
      const live = [...this.sessions.entries()].filter(([, s]) => s.running && s.pid !== undefined);
      const memory = treeMemory(await this.table(), live.map(([, s]) => s.pid!));
      for (const [, session] of live) session.memory = memory.get(session.pid!) ?? 0;
      const budget = this.settings.lsp.memoryBytes;
      const stops: Array<Promise<void>> = [];
      let rest = live;
      if (budget > 0) {
        for (const [key, session] of live) {
          if (session.memory <= budget) continue;
          const spec = this.settings.lsp.servers.find((s) => s.name === session.name);
          const reason = `${session.product ?? session.name} used ${formatBytes(session.memory)} in ${tildePath(session.folder)}, more than the ${formatBytes(budget)} that memory in the [lsp] part of ${tildePath(this.settings.file)} allows, so it was stopped. Raise that setting to use it here.`;
          if (spec) this.refuse(key, spec, session.folder, 'failed', reason, OVER_BUDGET_RETRY_MS);
          stops.push(this.stopSession(key, reason));
        }
        rest = live.filter(([, s]) => s.memory <= budget);
        let total = rest.reduce((n, [, s]) => n + s.memory, 0);
        // One that is answering something goes last; among the others, the one asked longest ago goes first.
        const order = [...rest].sort(([, a], [, b]) => Number(a.active > 0) - Number(b.active > 0) || a.lastUsed - b.lastUsed);
        while (total > budget && order.length > 1) {
          const [key, session] = order.shift()!;
          total -= session.memory;
          rest = rest.filter(([k]) => k !== key);
          stops.push(this.stopSession(key, 'stopped to keep language servers within the memory budget'));
        }
      }
      const idle = this.settings.lsp.idleMs;
      if (idle > 0) {
        for (const [key, session] of rest) {
          if (!session.active && Date.now() - session.lastUsed > idle) stops.push(this.stopSession(key, 'stopped after not being asked anything for a while'));
        }
      }
      await Promise.all(stops);
      if (!this.sessions.size && !this.starting.size && this.timer) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    } finally {
      this.ticking = false;
    }
  }

  /**
   * Tells a server which files changed on disk when the files under review moved on (a reload after
   * more commits or edits). Servers keep no watch of their own here, so without this they would go on
   * answering from what they read before.
   */
  async sync(session: Session, repoRoot: string, tree: string): Promise<void> {
    const from = session.tree;
    if (from === tree) return;
    // Set first: lookups arriving together for the same tree must not each send the changes.
    session.tree = tree;
    if (from === undefined) return;
    const out = await gitText(['diff', '--name-status', '-z', '--no-renames', from, tree], { cwd: repoRoot }).catch(() => '');
    const parts = out.split('\0');
    const changes: Array<{ uri: string; type: number }> = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const status = parts[i]![0];
      changes.push({ uri: pathToFileURL(join(repoRoot, parts[i + 1]!)).href, type: status === 'A' ? FILE_CREATED : status === 'D' ? FILE_DELETED : FILE_CHANGED });
    }
    for (let i = 0; i < changes.length; i += 1000) session.filesChanged(changes.slice(i, i + 1000));
  }

  /** Every server that is running, starting, or could not be used, for status views. */
  status(): ServerStatus[] {
    const out: ServerStatus[] = [];
    for (const session of this.sessions.values()) {
      if (!session.running) continue;
      const loading = session.loading;
      const remark = this.remarks.get(session);
      const note = loading ? session.busy() ?? 'Starting' : remark?.note;
      out.push({
        name: session.name, folder: session.folder, state: loading ? 'loading' : 'ready', command: session.command.bin,
        ...(session.product ? { product: session.product } : {}),
        ...(session.memory ? { memory: session.memory } : {}),
        ...(note ? { note } : {}),
        ...(remark?.via ? { environment: remark.via } : {}),
      });
    }
    for (const start of this.starting.values()) out.push({ name: start.name, folder: start.folder, state: 'starting' });
    // Shown until the server is asked for again and starts: the reason does not go away on its own.
    for (const refusal of this.refused.values()) out.push({ name: refusal.name, folder: refusal.folder, state: refusal.kind, note: refusal.reason, ...(refusal.own ? { own: refusal.own } : {}) });
    return out;
  }

  /** Stops every server. The broker cannot be used afterwards. */
  async dispose(): Promise<void> {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    const why = 'the review engine shut down';
    // One still on its way up is stopped now, not once it has answered, which it may never do.
    await Promise.all([this.stopAll(why), ...[...this.processes].filter((s) => !s.initialized).map((s) => s.stop(why))]);
    // Until here, this process ending all the same ends them outright.
    LIVE.delete(this);
  }
}
