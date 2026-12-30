// What the tests of the built program share: a checkout, folders of its own, and pages without a browser.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const linux = process.platform === 'linux';
export const raven = resolve(process.env.RAVEN_BIN ?? join(import.meta.dir, '../out/raven'));
export type Json = any;

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** Waits for `what` to be there, 10 seconds at most. */
export async function until<T>(what: () => T | undefined | false | null | Promise<T | undefined | false | null>, why: string, ms = 10_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
    const got = await what();
    if (got) return got;
  }
  throw new Error(`not in time: ${why}`);
}
export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // One that ended and wasn't waited for is no longer alive.
  return !Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim().startsWith('Z');
};
/** What everybody on the machine can read of how a process was started. */
export const commandLine = (pid: number) => Bun.spawnSync(['ps', '-ww', '-o', 'args=', '-p', String(pid)]).stdout.toString().trim();

export interface Ran { code: number; out: string; err: string }

/** A checkout with a change, and a home where no other raven is. Call `done` at the end. */
export function world(settings = '[web]\nport = 0\n') {
  // Short: a socket's path has 104 bytes on macOS.
  const dir = realpathSync(mkdtempSync(join(existsSync('/tmp') ? '/tmp' : tmpdir(), 'rvn-')));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const env: Record<string, string> = {
    PATH: `${bin}${delimiter}${process.env.PATH}`, HOME: dir, XDG_STATE_HOME: join(dir, 'state'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_RUNTIME_DIR: join(dir, 'run'),
    BROWSER: 'none', RAVEN_LSP: 'off', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LANG: 'C.UTF-8', TMPDIR: dir,
  };
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'pipe', env }).toString();
  const put = (path: string, text: string) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
  /** A program found before any other of its name. */
  const program = (name: string, script: string) => { put(`bin/${name}`, `#!/bin/sh\n${script}\n`); chmodSync(join(bin, name), 0o755); };
  mkdirSync(repo);
  mkdirSync(join(dir, 'run'), { mode: 0o700 });
  put('config/raven/config.toml', settings);
  // Neither GitHub nor a tailnet is asked for anything unless a test puts something here.
  program('gh', 'exit 1');
  program('tailscale', 'exit 1');
  git('init', '-qb', 'main');
  put('repo/a.go', 'package a\n\nfunc A() string {\n\treturn "old"\n}\n');
  put('repo/b.txt', 'one\n');
  git('add', '.');
  git('commit', '-qm', 'one');
  put('repo/a.go', 'package a\n\nfunc A() string {\n\treturn "new"\n}\n');

  // Elsewhere than on Linux a process is told by the file it runs, so each world has a copy.
  const copy = linux ? raven : join(bin, 'raven');
  if (!linux) copyFileSync(raven, copy);
  /** Those that run for this world. */
  const processes = (): number[] => Bun.spawnSync(['ps', '-axww', '-o', 'pid=,stat=,args=']).stdout.toString().split('\n').flatMap((line) => {
    const [, pid, stat, args = ''] = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line) ?? [];
    if (!pid || stat!.startsWith('Z') || args.startsWith('ps ')) return [];
    if (!linux) return args.includes(copy) ? [Number(pid)] : [];
    try { return readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`XDG_STATE_HOME=${env.XDG_STATE_HOME}\0`) ? [Number(pid)] : []; } catch { return []; }
  });

  const children = new Set<Command>();
  const start = (args: string[], more: Record<string, string> = {}) => { const c = new Command(copy, args, { ...env, ...more }, repo); children.add(c); return c; };
  const run = async (...args: string[]): Promise<Ran> => await start(args).ended();
  const status = async (): Promise<Json> => JSON.parse((await run('background', '--json')).out);
  /** The background process that runs. When there is none, what the last one said and what else runs is in the failure. */
  const running = async (): Promise<Json> => {
    const { status: s } = await status();
    if (s) return s;
    const log = join(dir, 'state/raven-blood/background.log');
    throw new Error(`no background process runs. Its log:\n${existsSync(log) ? readFileSync(log, 'utf8') : '(none)'}\nStill there:\n${processes().map((p) => `${p} ${commandLine(p)}`).join('\n') || '(nothing)'}`);
  };
  return {
    dir, repo, env, raven: copy, git, put, program, start, run, status, running, processes,
    async done() {
      for (const c of children) c.child.kill('SIGKILL');
      const { status: s } = await status();
      await run('background', 'stop');
      if (s) await until(() => !alive(s.pid), 'the background process ends');
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export type World = Awaited<ReturnType<typeof world>>;

export class Command {
  readonly child;
  out = '';
  err = '';
  private readonly read: Promise<unknown>;
  constructor(program: string, args: string[], env: Record<string, string>, cwd: string) {
    this.child = Bun.spawn([program, ...args], { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const take = async (from: ReadableStream<Uint8Array>, add: (text: string) => void) => {
      const decoder = new TextDecoder();
      for await (const chunk of from) add(decoder.decode(chunk, { stream: true }));
    };
    this.read = Promise.all([take(this.child.stdout, (t) => (this.out += t)), take(this.child.stderr, (t) => (this.err += t))]);
  }
  /** Where the page is, once it says so. */
  link(): Promise<string> {
    return until(() => /http:\/\/127\.0\.0\.1:\d+\/r\/[0-9a-f]+\//.exec(this.err + this.out)?.[0] ?? (this.child.exitCode !== null && (() => { throw new Error(`it left: ${this.err}`); })()), 'a link');
  }
  waiting() { return until(() => this.err.includes('Waiting for an answer'), 'it waits'); }
  async ended(ms = 20_000): Promise<Ran> {
    const code = await Promise.race([this.child.exited, sleep(ms).then(() => { throw new Error(`still running: ${this.err}`); })]);
    await this.read;
    return { code, out: this.out, err: this.err };
  }
}

/** A review's page as its program talks: requests out, answers and events in. */
export class Page {
  readonly events: Json[] = [];
  closed: { code: number; reason: string } | undefined;
  change: Json;
  review: Json;
  private readonly socket: WebSocket;
  private readonly asked = new Map<number, (m: Json) => void>();
  private next = 1;
  private constructor(link: string) {
    const url = new URL(link);
    this.socket = new WebSocket(`ws://${url.host}${url.pathname}ws`, { headers: { origin: url.origin } } as never);
    this.socket.onmessage = ({ data }) => {
      const m = JSON.parse(String(data));
      if (m.type !== 'event') { this.asked.get(m.id)?.(m); return; }
      this.events.push(m.event);
      if (m.event.review) this.review = m.event.review;
    };
    this.socket.onclose = ({ code, reason }) => { this.closed = { code, reason }; };
  }
  static async open(link: string): Promise<Page> {
    const page = new Page(link);
    await until(() => page.socket.readyState === 1 || (page.closed && (() => { throw new Error(`closed: ${page.closed?.code} ${page.closed?.reason}`); })()), 'the socket opens');
    await page.read();
    return page;
  }
  async read() { ({ change: this.change, review: this.review } = await this.ok({ type: 'open' })); }
  send(text: string | Uint8Array<ArrayBuffer>) { this.socket.send(text); }
  ask(command: Json): Promise<Json> {
    const id = this.next++;
    const answer = new Promise<Json>((done) => this.asked.set(id, done));
    this.send(JSON.stringify({ id, command }));
    return Promise.race([answer, sleep(15_000).then(() => { throw new Error(`no answer to ${command.type}`); })]);
  }
  async ok(command: Json): Promise<Json> {
    const m = await this.ask(command);
    if (m.type !== 'answer') throw new Error(`${command.type}: ${m.code}: ${m.message}`);
    if (m.answer.review) this.review = m.answer.review;
    return m.answer;
  }
  async comment(body: string) {
    await this.ok({ type: 'save_comment', snapshot_id: this.change.snapshot_id, anchor: { unit: 'a.go#A', path: 'a.go', side: 'head', lines: { start: 4, end: 4 }, quote: '' }, body });
  }
  /** What the page does when the reviewer agrees to what is sent. */
  async answer(decision: 'comment' | 'approve' | 'ask'): Promise<string> {
    const { ticket } = await this.ok({ type: 'prepare', snapshot_id: this.change.snapshot_id, decision });
    await this.ok({ type: 'send', ticket });
    return ticket;
  }
  leave() { this.socket.close(); return until(() => this.closed, 'the socket closes'); }
}
