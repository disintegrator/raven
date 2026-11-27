// Shared by the tests of the background process: folders of their own for each test (so a process of
// their own), the command as an agent runs it, and calls as the page makes them.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture, type Fixture } from '../../core/test/fixture.ts';

const BIN = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
const FAKE_LSP = fileURLToPath(new URL('../../core/test/fake-lsp.mjs', import.meta.url));
export const scratch = mkdtempSync(join(tmpdir(), 'raven-bg-'));

export function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'a.go': 'package app\n\nfunc One() int { return 1 }\n' });
  repo.git('branch', 'base');
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('second', { 'a.go': 'package app\n\nfunc One() int { return 1 }\n\nfunc Two() int { return One() + One() }\n' });
  return repo;
}
const freePort = () => new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

/** Folders of its own for one test: settings, state, and where the background process is reached. */
export interface World { env: Record<string, string>; home: string; lspLog: string; port: number }
const worlds: World[] = [];
export async function world(web = '', lsp = true): Promise<World> {
  const home = mkdtempSync(join(scratch, 'w-'));
  const lspLog = join(home, 'lsp.log');
  const port = await freePort();
  mkdirSync(join(home, 'config', 'raven'), { recursive: true });
  writeFileSync(join(home, 'config', 'raven', 'config.toml'), `[web]\nport = ${port}\n${web}\n[lsp]\nenabled = ${lsp}\nenvironment = "none"\n\n[lsp.servers.go]\ncommand = ["${process.execPath}", "${FAKE_LSP}"]\nenv = { FAKE_LSP_LOG = "${lspLog}" }\n`);
  const w = { home, lspLog, port, env: { ...process.env as Record<string, string>, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), XDG_RUNTIME_DIR: join(home, 'run'), BROWSER: 'none', RAVEN_CONFIG: '', RAVEN_LSP: '' } };
  worlds.push(w);
  return w;
}
export const raven = (w: World, ...args: string[]) => spawnSync(process.execPath, [BIN, ...args], { env: w.env, encoding: 'utf8' });
const commands: ChildProcess[] = [];
/**
 * Ends the commands and the background processes the tests have started. Each file that uses
 * world() registers this with its own after(): Bun runs every test file in one process and loads this
 * module once, so a hook registered here would belong to whichever file loaded it first and would run
 * before the files after it had started anything.
 */
export function stopWorlds(): void {
  for (const child of commands.splice(0)) if (child.exitCode === null) child.kill('SIGKILL');
  for (const w of worlds.splice(0)) raven(w, 'background', 'stop');
}

export interface Run {
  child: ChildProcess;
  /** The page's address on this machine, once the command has printed it: what a browser would open. */
  link: Promise<{ port: number; base: string; token: string; url: string }>;
  err(): string;
  done: Promise<{ code: number | null; out: string; err: string }>;
}
export function review(w: World, repo: Fixture, ...args: string[]): Run {
  const child = spawn(process.execPath, [BIN, 'review', repo.dir, '--no-open', '--base', 'base', ...args], { env: w.env, stdio: ['ignore', 'pipe', 'pipe'] });
  commands.push(child);
  let out = '';
  let err = '';
  child.stdout!.on('data', (c: Buffer) => (out += c.toString()));
  const link = new Promise<{ port: number; base: string; token: string; url: string }>((resolve, reject) => {
    child.stderr!.on('data', (c: Buffer) => {
      err += c.toString();
      const m = /(http:\/\/127\.0\.0\.1:(\d+)(\/r\/[\w-]+)\/\?t=([\w-]+))/.exec(err);
      if (m && /Waiting for an answer/.test(err)) resolve({ url: m[1]!, port: Number(m[2]), base: m[3]!, token: m[4]! });
    });
    child.once('exit', () => reject(new Error(`the command ended before printing a link:\n${err}`)));
  });
  link.catch(() => {});
  const done = new Promise<{ code: number | null; out: string; err: string }>((resolve) => child.once('close', (code) => resolve({ code, out, err })));
  return { child, link, err: () => err, done };
}
/** A call as the page makes it. */
export function call(at: { port: number; base: string; token: string }, path: string, body: unknown = {}, host?: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: at.port, path: `${at.base}${path}`, method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': at.token, ...(host ? { host } : {}) } }, (res) => {
      let text = '';
      res.on('data', (c: Buffer) => (text += c.toString()));
      res.on('end', () => {
        try { resolve({ status: res.statusCode ?? 0, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} }); } catch { resolve({ status: res.statusCode ?? 0, json: { text } }); }
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}
export const comment = async (at: { port: number; base: string; token: string }, body: string) => {
  const id = String((await call(at, '/api/open', { scope: 'all' })).json.id);
  await call(at, '/api/rpc/comment.upsert', { changeSetId: id, anchor: { path: 'a.go', side: 'new', line: 5 }, body });
  return id;
};
export const until = async (what: () => boolean | Promise<boolean>, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await what()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

