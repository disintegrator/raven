// `raven host` as the program that hosts it runs it, for its tests: started in a folder as the leader of
// a group, asked by id, and never left running.
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { World } from './world.ts';

const BIN = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
const ANSWER_MS = 20_000;

interface Reply { id: number; result?: unknown; error?: string }
export interface Host {
  child: ChildProcess;
  ask<T>(method: string, input?: object): Promise<T>;
  /** Writes a line as it is, and gives the answer to the id it has. */
  raw(id: number, line: string | Buffer): Promise<Reply>;
  write(text: string | Buffer): void;
  /** What came on standard output and answers nothing asked. */
  stray: string[];
  /** It has ended, and nothing it started holds its output. */
  ended: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** It has ended itself. */
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

const hosts: ChildProcess[] = [];
/** Ends every host a file started, and all in its group: each file registers it with its own after(). */
export function stopHosts(): void {
  for (const child of hosts.splice(0)) {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {
      // Nothing of it is left.
    }
  }
}

export function hostIn(w: World, dir: string): Host {
  const child = spawn(process.execPath, [BIN, 'host'], { cwd: dir, env: w.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  hosts.push(child);
  const waiting = new Map<number, (reply: Reply) => void>();
  const stray: string[] = [];
  let err = '';
  let pending = '';
  child.stderr.setEncoding('utf8').on('data', (c: string) => (err += c));
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop()!;
    for (const line of lines) {
      const reply = JSON.parse(line) as Reply;
      const one = waiting.get(reply.id);
      if (!one) stray.push(line);
      waiting.delete(reply.id);
      one?.(reply);
    }
  });
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  const answer = (id: number, what: string) => new Promise<Reply>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${what}\n${err}`)), ANSWER_MS);
    waiting.set(id, (reply) => (clearTimeout(timer), resolve(reply)));
    void ended.then(() => (clearTimeout(timer), reject(new Error(`the host ended before it answered ${what}\n${err}`))));
  });
  let last = 0;
  return {
    child, stray, ended, exited,
    write: (text) => void child.stdin.write(text),
    raw: (id, line) => {
      const reply = answer(id, line.toString().slice(0, 80));
      child.stdin.write(line);
      child.stdin.write('\n');
      return reply;
    },
    ask: async <T>(method: string, input?: object) => {
      const id = ++last;
      const reply = answer(id, method);
      child.stdin.write(`${JSON.stringify({ id, method, ...(input ? { input } : {}) })}\n`);
      const { error, result } = await reply;
      if (error !== undefined) throw new Error(error);
      return result as T;
    },
  };
}
