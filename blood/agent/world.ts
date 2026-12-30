// What the tests here share: repositories made for them, folders of their own for everything Raven keeps,
// and the program started as others start it. Nothing reaches this machine's own reviews or settings.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const RAVEN = resolve(process.env.RAVEN_BIN ?? join(import.meta.dir, '../out/raven'));
const ANSWER_MS = 20_000;
const trash = realpathSync(mkdtempSync(join(tmpdir(), 'raven-agent-')));
const started: ChildProcess[] = [];

/** Ends whatever a test left running, and all in its group, and removes what it made. */
export async function clean(): Promise<void> {
  for (const world of worlds.splice(0)) spawnSync(RAVEN, ['background', 'stop'], { env: world.env, timeout: 10_000 });
  for (const child of started.splice(0)) {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {
      // Nothing of it is left.
    }
  }
  rmSync(trash, { recursive: true, force: true });
}

export interface World {
  dir: string;
  repo: string;
  env: Record<string, string>;
  git(...args: string[]): string;
  write(path: string, text: string): void;
}
const worlds: World[] = [];

export const BASE = 'package a\n\n// Hi greets.\nfunc Hi() string {\n\treturn "hi"\n}\n\nfunc Bye() string {\n\treturn "bye"\n}\n';
export const HEAD = 'package a\n\n// Hi greets.\nfunc Hi() string {\n\tname := "you"\n\treturn "hello " + name\n}\n\nfunc Bye() string {\n\treturn "bye"\n}\n\nfunc More() int {\n\treturn 2\n}\n';

/** A checkout on branch `feature`, off `main`, with `greet.go` changed and not committed, and empty homes. */
export function world(): World {
  mkdirSync(trash, { recursive: true });
  const dir = mkdtempSync(join(trash, 'w-'));
  const repo = join(dir, 'repo');
  for (const name of ['repo', 'home', 'state', 'config', 'run', 'none']) mkdirSync(join(dir, name), { mode: 0o700 });
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '', LANG: 'C.UTF-8', HOME: join(dir, 'home'),
    XDG_STATE_HOME: join(dir, 'state'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_RUNTIME_DIR: join(dir, 'run'), XDG_CACHE_HOME: join(dir, 'home/cache'),
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    ...(process.env.RAVEN_PAGE ? { RAVEN_PAGE: process.env.RAVEN_PAGE } : {}), ...(process.env.RAVEN_SKILL ? { RAVEN_SKILL: process.env.RAVEN_SKILL } : {}),
  };
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=Rae', '-c', 'user.email=rae@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  const w: World = { dir, repo, env, git, write: (path, text) => { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); } };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Rae');
  w.write('greet.go', BASE);
  w.write('other.go', 'package a\n\nfunc Other() string { return Hi() }\n');
  git('add', '.');
  git('commit', '-qm', 'one');
  git('checkout', '-q', '-b', 'feature');
  w.write('greet.go', HEAD);
  worlds.push(w);
  return w;
}

// oxlint-disable-next-line typescript/no-explicit-any -- what comes over a pipe is looked at by the test
export type Json = any;

/** A program that answers lines with lines, each by its id. It leads a group of its own, as a runner starts it. */
export class Talk {
  readonly child: ChildProcess;
  /** Lines that answer nothing that was asked. */
  readonly stray: Json[] = [];
  err = '';
  readonly exited: Promise<number | null>;
  private waiting = new Map<number, (reply: Json) => void>();
  private last = 0;

  constructor(args: string[], options: { cwd: string; env: Record<string, string> }) {
    const child = spawn(RAVEN, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    this.child = child;
    started.push(child);
    child.stderr.setEncoding('utf8').on('data', (text: string) => { this.err += text; });
    child.stdin.on('error', () => {});
    let rest = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        const reply = JSON.parse(line); // Anything else on standard output fails here.
        const one = this.waiting.get(reply.id);
        if (!one) { this.stray.push(reply); continue; }
        this.waiting.delete(reply.id);
        one(reply);
      }
    });
    this.exited = new Promise((done) => { child.once('exit', (code) => done(code)); });
  }

  id(): number { return ++this.last; }

  /** The reply to `id`. */
  heard(id: number, what = `request ${id}`, ms = ANSWER_MS): Promise<Json> {
    return new Promise((done, failed) => {
      const timer = setTimeout(() => failed(new Error(`no answer to ${what}\n${this.err}`)), ms);
      this.waiting.set(id, (reply) => { clearTimeout(timer); done(reply); });
      void this.exited.then(() => { clearTimeout(timer); failed(new Error(`it ended before it answered ${what}\n${this.err}`)); });
    });
  }

  write(text: string | Buffer): void { this.child.stdin!.write(text); }
  end(): Promise<number | null> { this.child.stdin!.end(); return this.exited; }
}

/** Protocol 1 of `raven host`, as Pi Roam's worker speaks it. */
export class PiHost extends Talk {
  constructor(w: World, env = w.env) { super(['host'], { cwd: w.repo, env }); }

  start(method: string, input?: object): Promise<Json> {
    const id = this.id();
    const reply = this.heard(id, method);
    this.write(`${JSON.stringify({ id, method, ...(input ? { input } : {}) })}\n`);
    return reply;
  }
  async ask(method: string, input?: object): Promise<Json> {
    const { result, error } = await this.start(method, input);
    if (error !== undefined) throw new Error(error);
    return result;
  }
  /** The page's own command, as pi.js carries it. */
  async command(command: object, page = 'page-1'): Promise<Json> {
    const { messages } = await this.ask('rpc', { method: 'raven.command', input: { page, request: { id: 7, command } } });
    const [message] = messages;
    if (message.id !== 7) throw new Error(`the answer is to ${message.id}`);
    if (message.type !== 'answer') throw new Error(`${message.code}: ${message.message}`);
    return message.answer;
  }
  async open(page = 'page-1'): Promise<Json> {
    const opened = await this.ask('open', { scope: 'all', page });
    return opened.messages[0].answer;
  }
}

/** The unit of a declaration in an opened change, and an anchor on some of its lines. */
export function anchor(opened: Json, name: string, start: number, end = start): Json {
  const file = opened.change.files.find((f: Json) => f.units.some((u: Json) => u.name === name));
  return { unit: file.units.find((u: Json) => u.name === name).key, path: file.path, side: 'head', lines: { start, end }, quote: '' };
}
