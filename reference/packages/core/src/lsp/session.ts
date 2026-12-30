// One running language server: a process serving one project folder. It is started, told which
// documents are open and what changed on disk, asked questions, and stopped. It never edits anything:
// every request the server makes that would change a file is refused.
import { spawn, type ChildProcess } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Connection, METHOD_NOT_FOUND, RpcError } from './rpc.ts';
import type { FoundCommand } from './resolve.ts';

/** Documents kept open in a server. Past this, the one asked about longest ago is closed. */
const MAX_OPEN_DOCUMENTS = 48;
const STDERR_LINES = 12;
/** How long after starting a server may take to say it is reading the project. */
const SETTLE_MS = 4000;

export interface SessionInit {
  /** The server's row in the settings: "go". */
  name: string;
  command: FoundCommand;
  /** The project folder, as a full path. The server starts in it. */
  folder: string;
  env: Record<string, string | undefined>;
  options?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  /** How long the server has to answer the first message. */
  startTimeoutMs?: number;
  /**
   * True to leave the server in this process's group, where whoever started this process ends it with
   * the rest, however this process ends (raven host). Otherwise it has a group of its own.
   */
  inheritGroup?: boolean;
}

/** A file event, as the protocol numbers them. */
export const FILE_CREATED = 1;
export const FILE_CHANGED = 2;
export const FILE_DELETED = 3;

/** A server's version as a short word. gopls sends its whole build record as JSON; its Version field is the version. */
function versionOf(version: unknown): string | undefined {
  if (typeof version !== 'string' || !version.trim()) return undefined;
  let v = version.trim();
  if (v.startsWith('{')) {
    try {
      const record = JSON.parse(v) as { Version?: unknown; version?: unknown };
      v = String(record.Version ?? record.version ?? '');
    } catch {
      return undefined;
    }
  }
  v = v.replace(/^v(?=\d)/, '');
  return v && v.length <= 40 ? v : undefined;
}

interface ProgressValue {
  kind?: string;
  title?: string;
  message?: string;
  percentage?: number;
}

export class Session {
  readonly name: string;
  readonly folder: string;
  readonly command: FoundCommand;
  /** Resolves once the server has answered the first message; rejects when it could not start. */
  readonly started: Promise<void>;
  readonly startedAt = Date.now();
  pid: number | undefined;
  /** What the server calls itself: "gopls 0.24.0". */
  product: string | undefined;
  /** When something was last asked of it. */
  lastUsed = Date.now();
  /** Resident memory at the last sample, in bytes. */
  memory = 0;
  /** Requests waiting for an answer. */
  active = 0;
  /** Why it stopped, once it has. */
  ended: string | undefined;
  /** The tree of files the server was last told about (see Broker.sync). */
  tree: string | undefined;
  /** Called once, when the server stops for any reason. */
  onEnd: ((reason: string) => void) | undefined;

  private readonly child: ChildProcess;
  /** The server leads a process group of its own, so a signal to the group reaches it and what it started, and nothing else. */
  private readonly ownGroup: boolean;
  private readonly conn: Connection;
  private readonly settings: Record<string, unknown>;
  private readonly progress = new Map<string | number, string>();
  private readonly documents = new Map<string, { version: number; text: string }>();
  private readonly stderr: string[] = [];
  /** Resolves when the process is gone, or was never there. */
  readonly gone: Promise<void>;
  private exited = false;
  private ready = false;
  /** Set once the server has finished its first piece of work or answered something: it has read the project. */
  private warmed = false;

  constructor(init: SessionInit) {
    this.name = init.name;
    this.folder = init.folder;
    this.command = init.command;
    this.settings = init.settings ?? {};
    this.ownGroup = !init.inheritGroup;
    // Its own process group, so stopping it also stops anything it started (a launcher's real server).
    // One that shares this process's group is never signalled as a group: that would end this process too.
    this.child = spawn(init.command.bin, init.command.args, {
      cwd: init.folder,
      env: init.env as NodeJS.ProcessEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: this.ownGroup,
    });
    this.pid = this.child.pid;
    this.gone = this.pid === undefined ? Promise.resolve() : new Promise((resolve) => this.child.once('exit', () => resolve()));
    this.child.on('error', (err) => this.end(`${basename(init.command.bin)} could not be started: ${err.message}`));
    // How it exited is the reason worth showing, with the last thing it wrote. That is known once its
    // output has been read to the end ('close'); a moment after 'exit' is long enough if something it
    // started still holds the output open.
    const gone = (code: number | null, signal: NodeJS.Signals | null) => {
      const how = signal ? `was stopped by ${signal}` : `exited with code ${code}`;
      // The last few lines, not the last alone: a tool that starts the server for us (mise) ends on a
      // line about itself, and says what went wrong above it.
      const said = this.stderr.slice(-5).join(' ').slice(0, 500);
      this.end(`${basename(init.command.bin)} ${how}${said ? `: ${said}` : ''}`);
    };
    this.child.on('exit', (code, signal) => {
      this.exited = true;
      setTimeout(() => gone(code, signal), 250).unref();
    });
    this.child.on('close', gone);
    this.child.stderr!.on('error', () => {});
    this.child.stderr!.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n')) if (line.trim()) this.stderr.push(line.trim().slice(0, 300));
      if (this.stderr.length > STDERR_LINES) this.stderr.splice(0, this.stderr.length - STDERR_LINES);
    });
    this.conn = new Connection(this.child.stdout!, this.child.stdin!, {
      request: (method, params) => this.asked(method, params),
      notification: (method, params) => this.told(method, params),
      // The process exiting usually follows at once and says more; if it does not, this is the reason.
      broken: (reason) => void setTimeout(() => this.end(reason), 500).unref(),
    });
    this.started = this.initialize(init);
    // Nothing may be waiting on it yet; a failure is read from `ended` or by whoever awaits `started`.
    this.started.catch(() => {});
  }

  private async initialize(init: SessionInit): Promise<void> {
    const uri = pathToFileURL(init.folder).href;
    const timeout = AbortSignal.timeout(init.startTimeoutMs ?? 30_000);
    let result: { capabilities?: unknown; serverInfo?: { name?: string; version?: string } };
    try {
      result = await this.conn.request('initialize', {
        processId: process.pid,
        clientInfo: { name: 'raven' },
        rootUri: uri,
        rootPath: init.folder,
        workspaceFolders: [{ uri, name: basename(init.folder) }],
        ...(init.options ? { initializationOptions: init.options } : {}),
        capabilities: {
          general: { positionEncodings: ['utf-16'] },
          window: { workDoneProgress: true },
          workspace: {
            configuration: true,
            workspaceFolders: true,
            // Servers that keep no watch of their own rely on being told what changed on disk.
            didChangeWatchedFiles: { dynamicRegistration: true, relativePatternSupport: true },
          },
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: false },
            definition: { linkSupport: true },
            implementation: { linkSupport: true },
            references: {},
            hover: { contentFormat: ['markdown', 'plaintext'] },
          },
        },
      }, timeout);
    } catch (err) {
      const why = this.ended ?? (timeout.aborted ? `${basename(init.command.bin)} did not answer within ${Math.round((init.startTimeoutMs ?? 30_000) / 1000)} seconds of starting` : err instanceof Error ? err.message : String(err));
      void this.stop(why);
      throw new Error(why);
    }
    const info = result?.serverInfo;
    this.product = info?.name ? [info.name, versionOf(info.version)].filter(Boolean).join(' ') : undefined;
    this.conn.notify('initialized', {});
    this.ready = true;
  }

  /** A request from the server. Nothing here changes a file or shows the person a dialog. */
  private asked(method: string, params: unknown): unknown {
    switch (method) {
      case 'workspace/configuration': {
        const items = (params as { items?: Array<{ section?: string }> } | undefined)?.items ?? [];
        return items.map((item) => this.setting(item.section));
      }
      case 'workspace/workspaceFolders':
        return [{ uri: pathToFileURL(this.folder).href, name: basename(this.folder) }];
      case 'client/registerCapability':
      case 'client/unregisterCapability':
      case 'window/workDoneProgress/create':
      case 'window/showMessageRequest':
        return null;
      case 'window/showDocument':
        return { success: false };
      case 'workspace/applyEdit':
        return { applied: false, failureReason: 'this client only reads' };
      default:
        throw new RpcError(METHOD_NOT_FOUND, `${method} is not supported`);
    }
  }

  /** A section of the server's settings: "gopls", or a dotted path into them such as "typescript.format". */
  private setting(section: string | undefined): unknown {
    if (!section) return this.settings;
    if (section in this.settings) return this.settings[section];
    let at: unknown = this.settings;
    for (const part of section.split('.')) {
      if (typeof at !== 'object' || at === null || !(part in at)) return null;
      at = (at as Record<string, unknown>)[part];
    }
    return at ?? null;
  }

  private told(method: string, params: unknown): void {
    if (method !== '$/progress') return;
    const { token, value } = (params ?? {}) as { token?: string | number; value?: ProgressValue };
    if (token === undefined || !value) return;
    // gopls ends its messages with advice for editor users: (Set "analysisProgressReporting" to false …).
    const say = (title: string | undefined, message: string | undefined) => [title, message?.replace(/\s*\(Set "[^)]*\)\s*$/, '')].filter(Boolean).join(': ');
    if (value.kind === 'end') {
      this.progress.delete(token);
      if (!this.progress.size) this.warmed = true;
    } else if (value.kind === 'begin') this.progress.set(token, say(value.title, value.message));
    else if (value.kind === 'report' && value.message) this.progress.set(token, say((this.progress.get(token) ?? '').split(': ')[0], value.message));
  }

  /** What the server says it is doing ("Setting up workspace: Loading packages"), while it is doing something. */
  busy(): string | undefined {
    for (const text of this.progress.values()) if (text) return text;
    return this.progress.size ? 'working' : undefined;
  }

  /**
   * Still reading the project for the first time. Servers go on reporting work for as long as they
   * run (gopls analyses in the background), so later work is not loading: by then it answers. A
   * server gets a few seconds after starting to say what it is doing before it counts as ready.
   */
  get loading(): boolean {
    return this.running && !this.warmed && (this.progress.size > 0 || Date.now() - this.startedAt < SETTLE_MS);
  }

  get running(): boolean {
    return this.ended === undefined && !this.exited;
  }

  /** True once the first message was answered: the server takes requests. */
  get initialized(): boolean {
    return this.ready && this.running;
  }

  /**
   * Makes the server read a file as the given text, whatever is on disk: the text under review. A
   * document already open is updated only when the text differs.
   */
  open(uri: string, languageId: string, text: string): void {
    const doc = this.documents.get(uri);
    if (!doc) {
      this.conn.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text } });
      this.documents.set(uri, { version: 1, text });
      for (const [oldest] of this.documents) {
        if (this.documents.size <= MAX_OPEN_DOCUMENTS) break;
        this.close(oldest);
      }
      return;
    }
    // Asked about again: it is the newest.
    this.documents.delete(uri);
    this.documents.set(uri, doc);
    if (doc.text === text) return;
    doc.version++;
    doc.text = text;
    this.conn.notify('textDocument/didChange', { textDocument: { uri, version: doc.version }, contentChanges: [{ text }] });
  }

  /** Hands a file back to what is on disk. */
  close(uri: string): void {
    if (!this.documents.delete(uri)) return;
    this.conn.notify('textDocument/didClose', { textDocument: { uri } });
  }

  /** Tells the server that files changed on disk. Open copies of them are closed, so the disk is read again. */
  filesChanged(changes: Array<{ uri: string; type: number }>): void {
    if (!changes.length) return;
    for (const change of changes) this.close(change.uri);
    this.conn.notify('workspace/didChangeWatchedFiles', { changes });
  }

  async request<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    await this.started;
    this.lastUsed = Date.now();
    this.active++;
    try {
      const result = await this.conn.request<T>(method, params, signal);
      this.warmed = true;
      return result;
    } finally {
      this.active--;
      this.lastUsed = Date.now();
    }
  }

  /** Records that the server is no longer in use. The first reason given is the one kept. */
  private finish(reason: string): boolean {
    if (this.ended !== undefined) return false;
    this.ended = reason;
    this.progress.clear();
    this.documents.clear();
    this.onEnd?.(reason);
    return true;
  }

  /** The server stopped or its connection broke: nothing more can be asked, and the process must go. */
  private end(reason: string): void {
    this.finish(reason);
    this.conn.close(this.ended ?? reason);
    this.signal('SIGTERM');
    // What a launcher started in this process's group is not signalled: its id, once looked up, could
    // be another's by then. It hears its input end, and one deaf to that ends with the group.
    if (!this.ownGroup) this.child.stdin?.destroy();
  }

  private signal(signal: NodeJS.Signals): void {
    if (this.exited || this.pid === undefined) return;
    if (!this.ownGroup) return void this.child.kill(signal);
    try {
      // A negative id reaches the whole process group.
      process.kill(-this.pid, signal);
    } catch {
      try {
        this.child.kill(signal);
      } catch {
        // Already gone.
      }
    }
  }

  /** Ends the process at once, without a word: for when this process is itself going away. */
  kill(): void {
    this.signal('SIGKILL');
  }

  /** Stops the server: asked politely first, then made to. Resolves when the process is gone. */
  async stop(reason: string): Promise<void> {
    const within = (ms: number) => Promise.race([this.gone.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms).unref())]);
    if (this.ended === undefined && this.ready && !this.conn.closed) {
      await this.conn.request('shutdown', null, AbortSignal.timeout(2000)).catch(() => {});
      this.conn.notify('exit', null);
      this.finish(reason);
      if (await within(1500)) return void this.conn.close(reason);
    }
    this.end(reason);
    if (await within(2500)) return;
    this.signal('SIGKILL');
    await within(2000);
  }
}
