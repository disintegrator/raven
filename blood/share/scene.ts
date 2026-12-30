// Checkouts and the built `raven` for the tests of sharing, each in folders of its own.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const raven = process.env.RAVEN_BIN ?? join(import.meta.dir, '../out/raven');
export const trash = realpathSync(mkdtempSync(join(tmpdir(), 'raven-share-')));
/** The next checkout makes it again: test files that run in one process share this. */
export const clean = () => rmSync(trash, { recursive: true, force: true });

const bare = join(trash, 'bare.html');
const home = join(trash, 'home');
function ready() {
  mkdirSync(home, { recursive: true });
  mkdirSync(join(trash, 'run'), { recursive: true, mode: 0o700 });
  // No port of this machine's own raven, and none of its settings.
  mkdirSync(join(home, 'config/raven'), { recursive: true });
  writeFileSync(join(home, 'config/raven/config.toml'), '[web]\nport = 0\n');
  // For a program that was built without its page: the least that has room for a review.
  writeFileSync(bare, '<!doctype html><html><head><!--raven:data--></head><body><script>document.title = "page"</script></body></html>\n');
}
export const env: Record<string, string | undefined> = { ...process.env, HOME: home, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config'), XDG_RUNTIME_DIR: join(trash, 'run'), BROWSER: 'none', RAVEN_LSP: 'off', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', RAVEN_PAGE: process.env.RAVEN_PAGE ?? bare };
export { home };

export const EMAIL = 'ada@secret.example';
const as = ['-c', 'user.name=Ada', '-c', `user.email=${EMAIL}`];
export const git = (cwd: string, ...args: string[]) => execFileSync('git', [...as, ...args], { cwd, env, stdio: 'pipe' }).toString();
export const put = (dir: string, path: string, text: string | Buffer) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };

let n = 0;
/** A repository with one commit and an edit on top of it that isn't committed. */
export function checkout() {
  ready();
  const dir = join(trash, `s${++n}`);
  const repo = join(dir, 'widgets');
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Ada');
  git(repo, 'config', 'user.email', EMAIL);
  put(repo, 'a.go', 'package a\n\nfunc A() {\n\told()\n}\n');
  put(repo, 'b.go', 'package a\n\nfunc B() {\n\tA()\n}\n');
  put(repo, 'secret.env', 'TOKEN=not-in-the-change\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'one');
  put(repo, 'a.go', 'package a\n\nfunc A() {\n\tnew()\n}\n');
  put(repo, 'page.html', '</script><script>document.title = "owned"</script><!-- <script> \u2028 é\n');
  put(repo, 'logo.png', Buffer.from([0x89, 0x50, 0, 1]));
  return { dir, repo, state: join(dir, 'state') };
}
export type Checkout = ReturnType<typeof checkout>;

/** `raven`, with nothing but what it says. */
export function run(args: string[], cwd = trash) {
  const r = spawnSync(raven, args, { cwd, env, timeout: 60_000 });
  return { code: r.status, out: r.stdout.toString(), err: r.stderr.toString() };
}
export function ok(args: string[], cwd?: string) {
  const r = run(args, cwd);
  if (r.code !== 0) throw new Error(`raven ${args.join(' ')}: ${r.code}: ${r.err}`);
  return r.out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
/** One process for the page's side, or with `agent` for an agent's: opens, then says each command. */
export function host(c: Checkout, commands: ((snapshot: string, review: Json) => object)[] = [], agent = false): Json[] {
  const args = ['host', '--repo', c.repo, '--state', c.state, ...(agent ? ['--agent'] : [])];
  const say = (lines: object[]) => {
    const r = spawnSync(raven, args, { env, input: lines.map((command, i) => `${JSON.stringify({ id: i + 1, command })}\n`).join(''), timeout: 60_000, maxBuffer: 1 << 28 });
    return r.stdout.toString().trim().split('\n').map((l) => JSON.parse(l) as Json).filter((m) => m.type !== 'event');
  };
  const [first] = say([{ type: 'open' }]);
  if (first.type !== 'answer') throw new Error(first.message);
  const { change, review } = first.answer;
  const rest = say([{ type: 'open' }, ...commands.map((f) => f(change.snapshot_id, review))]);
  for (const m of rest) if (m.type !== 'answer') throw new Error(m.message);
  return rest.map((m) => m.answer);
}
export const at = (path: string, line: number, unit = `${path}#`) => ({ unit, path, side: 'head', lines: { start: line, end: line }, quote: '' });
export const comment = (path: string, line: number, body: string, unit?: string) => (snapshot_id: string) => ({ type: 'save_comment', snapshot_id, anchor: at(path, line, unit), body });
export const review = (c: Checkout): Json => host(c)[0].review;

const START = '<script type="application/json" id="raven-data">';
/** What a file holds. */
export function held(file: string): Json {
  const html = readFileSync(file, 'utf8');
  const from = html.indexOf(START) + START.length;
  return JSON.parse(html.slice(from, html.indexOf('</script>', from)));
}
/** The file with something else in it, as a reader's page or somebody with a grudge would write it. */
export function rewritten(file: string, to: string, change: (data: Json) => void) {
  const data = held(file);
  change(data);
  writeFileSync(to, `<!doctype html><head>${START}${JSON.stringify(data).replace(/</g, '\\u003c')}</script></head>`);
  return to;
}
