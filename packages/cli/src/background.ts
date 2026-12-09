// What the command line and the background process share: where the process is reached, and what
// they say to each other.
//
// They talk over a Unix socket in a folder only the person can enter, one line of JSON a message.
// A command connects, says what it wants, and for a review keeps the connection open while it waits:
// the process knows a command is waiting for as long as its connection lasts.
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readdirSync, statSync } from 'node:fs';
import { connect as connectSocket, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateRoot } from '@raven/core';
import { compiled, version } from './build-info.ts';
import type { Comment, FocusFold, Inquiry, ShownAs, Thread } from '@raven/protocol';

/** A review as an agent needs to know it to write about it: what it compares, its files, and the units of each. */
export interface Described {
  base: string;
  head: string;
  files: Array<{
    path: string; status: string; additions: number; deletions: number;
    /** Left out of the review by a rule (generated code, a lockfile): it has no units. */
    skipped?: true;
    /** The changed declarations, each with its lines in the file as it stands. */
    units: Array<{ name: string; kind: string; lines?: [number, number] }>;
    /** The lines the change adds, in the file as it stands, and removes, in the file as it was: first and last of each run. */
    added?: Array<[number, number]>;
    removed?: Array<[number, number]>;
  }>;
  inquiries: Array<{ id: string; title: string; author: string; stops: number }>;
  /** How many runs an agent folded away, and the view the review opens in. */
  focus: { folds: number; view: ShownAs; by: 'agent' | 'settings' };
}

/** Runs of changed lines to fold away in the Focus view, as an agent gives them. */
export interface FocusInput {
  author?: string;
  folds: Array<{ path: string; side: 'new' | 'old'; line: number; endLine?: number; why: string }>;
}

/** A line of inquiry as whoever writes it gives it: a title, what it adds up to, and the places that show it. */
export interface InquiryInput {
  title: string;
  /** In Markdown: it opens the line of inquiry, in a panel of its own. */
  summary: string;
  /** Each note shows its number: the stops are steps to read in order. */
  numbered?: boolean;
  author?: string;
  stops: Array<{ path: string; line?: number; endLine?: number; body: string }>;
}

export type Request =
  | {
    op: 'review'; dir: string; base?: string; head?: string; title?: string; pullRequests?: boolean; tailscale?: boolean;
    /** False to be told where the page is and no more: whoever asks does not wait for the answer on this connection. */
    wait?: boolean;
    /** Who waits, to start a sentence on the page: "An agent". Left out, a command. */
    who?: string;
    /** Whoever asks takes follow-ups (an agent's tools do): the page then offers them. */
    followups?: boolean;
  }
  /**
   * Waits for the answer of a review that is open already: the one a session message named with this
   * id. With `followups`, follow-ups the reviewer asks are an answer too, given with any other.
   */
  | { op: 'wait'; id: string; who?: string; followups?: boolean }
  /** An agent's replies to follow-ups it was given, in a review that is open already. */
  | { op: 'reply'; id: string; replies: Array<{ id: string; body: string }>; who?: string }
  /** Writes a line of inquiry out in a review that is open already, for its reader to walk. */
  | { op: 'inquiry'; id: string; inquiry: InquiryInput }
  /** Takes lines of inquiry out of a review that is open already, or puts them in an order, by id. */
  | { op: 'inquiries'; id: string; remove?: string[]; order?: string[] }
  /** What an open review holds: its files and their units, and what has been written to explain it. */
  | { op: 'describe'; id: string }
  /** Folds runs of changed lines away in an open review, in place of those folded before. */
  | { op: 'focus'; id: string; focus: FocusInput }
  /** Shows an open review in this view, on every page open on it. */
  | { op: 'view'; id: string; shown: ShownAs }
  /** The command has the answer it was sent. */
  | { op: 'ack' }
  | { op: 'status' }
  | { op: 'stop' };

export interface SessionInfo {
  id: string;
  title: string;
  dir: string;
  /** The review's page on this machine, with its key. */
  url: string;
  /** The same page on the tailnet, when it is published there. */
  tailnet?: string;
  /** A command is waiting for its answer. */
  waiting: boolean;
}

export type Event =
  | ({ event: 'session'; existing: boolean; pullRequest?: number; summary?: { files: number; additions: number; deletions: number; base: string; head: string }; notes: string[] } & SessionInfo)
  // An answer, and the follow-ups asked with it for whoever takes them: the threads they are in, each
  // up to the follow-up asked. Follow-ups alone are an answer of their own.
  | { event: 'answer'; decision: 'commented'; markdown: string; comments: Comment[]; followups?: Thread[] }
  | { event: 'answer'; decision: 'approved'; followups?: Thread[] }
  | { event: 'answer'; decision: 'asked'; followups: Thread[] }
  /** Replies written; and the follow-ups asked meanwhile, which whoever replied has now. */
  | ({ event: 'replied'; replied: Thread[]; asked: Thread[] } & SessionInfo)
  | { event: 'status'; pid: number; port: number; fingerprint: string; startedAt: string; sessions: SessionInfo[]; published?: string; unpublished?: string }
  | ({ event: 'inquiry'; inquiry: Inquiry } & SessionInfo)
  | ({ event: 'inquiries'; inquiries: Inquiry[] } & SessionInfo)
  | ({ event: 'described'; change: Described } & SessionInfo)
  | ({ event: 'focused'; folds: FocusFold[] } & SessionInfo)
  | ({ event: 'shown'; shown: ShownAs } & SessionInfo)
  | { event: 'stopping' }
  | { event: 'error'; message: string };

/** The folder the socket is in: the person's runtime folder when the system gives one, else raven's state folder. */
export function runtimeDir(env: Record<string, string | undefined> = process.env): string {
  return env.XDG_RUNTIME_DIR ? join(env.XDG_RUNTIME_DIR, 'raven') : join(stateRoot(), 'run');
}
export const socketPath = (env: Record<string, string | undefined> = process.env) => join(runtimeDir(env), 'background.sock');
export const logPath = () => join(stateRoot(), 'background.log');

const SOURCES = fileURLToPath(new URL('../..', import.meta.url));
/**
 * Which code this is: the newest change among the source files. A background process started from
 * older code than the command asking it is replaced, when no review depends on it.
 */
export function fingerprint(): string {
  // A binary is its release: nothing beside it to look at.
  if (compiled) return version;
  let newest = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'test' || entry.name.startsWith('.')) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|json)$/.test(entry.name)) newest = Math.max(newest, statSync(full).mtimeMs);
    }
  };
  try {
    walk(SOURCES);
  } catch {
    // Unreadable sources: every process then counts as the same code.
  }
  return String(Math.round(newest));
}

/** A connection to the background process, or undefined when none is listening. */
export function connect(env: Record<string, string | undefined> = process.env): Promise<Socket | undefined> {
  return new Promise((resolve) => {
    const socket = connectSocket(socketPath(env));
    socket.once('connect', () => resolve(socket));
    socket.once('error', () => resolve(undefined));
  });
}

export const say = (socket: Socket, message: Request | Event) => void socket.write(`${JSON.stringify(message)}\n`);

/** Calls back with each message that arrives on a connection, and once with undefined when it ends. */
export function hear<T>(socket: Socket, each: (message: T | undefined) => void): void {
  let pending = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    pending += chunk;
    for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      if (!line.trim()) continue;
      try {
        each(JSON.parse(line) as T);
      } catch {
        // A line that is not a message is passed over.
      }
    }
  });
  socket.once('close', () => each(undefined));
  socket.on('error', () => {});
}

/** One question and its answer: connects, asks, resolves with the first message back. */
export async function ask(request: Request, env: Record<string, string | undefined> = process.env): Promise<Event | undefined> {
  const socket = await connect(env);
  if (!socket) return undefined;
  return new Promise((resolve) => {
    hear<Event>(socket, (message) => {
      resolve(message);
      socket.destroy();
    });
    say(socket, request);
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Starts the background process, apart from this command: it goes on when the command ends. */
function start(env: Record<string, string | undefined>): void {
  mkdirSync(dirname(logPath()), { recursive: true });
  const log = openSync(logPath(), 'a');
  try {
    // A binary is the program itself; from source, the runtime runs bin.ts.
    const program = compiled ? [] : [...process.execArgv, fileURLToPath(new URL('./bin.ts', import.meta.url))];
    const child = spawn(process.execPath, [...program, 'background', 'run'], { detached: true, stdio: ['ignore', log, log], env: env as NodeJS.ProcessEnv });
    child.unref();
  } finally {
    closeSync(log);
  }
}

/**
 * A connection to the background process, started first when it is not running. One that runs older
 * code than this command is stopped and started anew when no review depends on it; when one does, it
 * is used as it is, and `older` says so.
 */
export async function ensure(env: Record<string, string | undefined> = process.env): Promise<{ socket: Socket; older: boolean }> {
  const status = await ask({ op: 'status' }, env);
  let older = status?.event === 'status' && status.fingerprint !== fingerprint();
  if (older && status?.event === 'status' && !status.sessions.length) {
    await ask({ op: 'stop' }, env);
    for (let i = 0; i < 50 && (await connect(env).then((s) => (s?.destroy(), !!s))); i++) await sleep(100);
    older = false;
  }
  let socket = await connect(env);
  if (socket) return { socket, older };
  start(env);
  for (let i = 0; i < 150; i++) {
    await sleep(100);
    socket = await connect(env);
    if (socket) return { socket, older: false };
  }
  throw new Error(`The background process did not start. What it said is in ${logPath()}. Use --no-background to serve this review from the command itself.`);
}
