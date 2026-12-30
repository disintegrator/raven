// `raven review --no-background` as an agent runs it: the command serves the page itself, the link it
// prints is used the way the page would use it, and what the command prints back is read. Tailscale
// is a stand-in script, so nothing is published anywhere. (The background process: background.test.ts.)
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { publishOnTailnet } from '../src/publish.ts';
import { opener } from '../src/open.ts';

const BIN = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'raven-review-'));

function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', { 'a.txt': 'one\n' });
  repo.git('branch', 'base');
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('second', { 'a.txt': 'one\ntwo\n', 'b.txt': 'new\n' });
  return repo;
}

/** A stand-in for the tailscale command: connected, and serving until it is interrupted. */
function fakeTailscale(kind: 'ok' | 'refuses' | 'stopped' | 'asks' = 'ok'): { dir: string; log: string } {
  const dir = mkdtempSync(join(scratch, 'ts-'));
  const log = join(dir, 'log');
  const serve = {
    // Ready to be stopped before it says it is up: a stop can come the moment it has.
    ok: `trap 'echo stopped >> "${log}"; exit 0' INT TERM; printf 'Available within your tailnet:\\n\\nhttps://box.example.ts.net:%s/\\n|-- proxy %s\\n\\nPress Ctrl+C to exit.\\n' "\${2#--https=}" "$3"; while :; do sleep 0.05; done`,
    refuses: `echo 'serve config denied: Access denied: serve config denied' >&2; exit 1`,
    stopped: `exit 1`,
    // What it prints when Serve is not turned on for the tailnet: a link, but not to this machine.
    asks: `printf 'Serve is not enabled on your tailnet.\\nTo enable, visit:\\n\\n         https://login.tailscale.com/f/serve?node=abc\\n'; trap 'exit 0' INT TERM; while :; do sleep 0.05; done`,
  }[kind];
  writeFileSync(join(dir, 'tailscale'), `#!/bin/sh
echo "$@" >> "${log}"
if [ "$1" = status ]; then printf '{"BackendState":"${kind === 'stopped' ? 'Stopped' : 'Running'}","Self":{"DNSName":"Box.Example.ts.net."}}'; exit 0; fi
if [ "$1" = serve ]; then ${serve}; fi
exit 2
`);
  chmodSync(join(dir, 'tailscale'), 0o755);
  return { dir, log };
}

const running: ChildProcess[] = [];
after(() => {
  for (const child of running) if (child.exitCode === null) child.kill('SIGKILL');
});

interface Run {
  child: ChildProcess;
  /** Resolves with the page's address on this machine, once the command has printed it. */
  link: Promise<{ port: number; token: string }>;
  err(): string;
  /** Resolves when the command ends, with what it printed and its exit code. */
  done: Promise<{ code: number | null; out: string; err: string }>;
}
function run(repo: Fixture, args: string[], env: Record<string, string> = {}): Run {
  const home = mkdtempSync(join(scratch, 'home-'));
  const child = spawn(process.execPath, [BIN, 'review', repo.dir, '--no-open', '--no-background', ...args], {
    env: { ...process.env, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), XDG_RUNTIME_DIR: join(home, 'run'), RAVEN_LSP: 'off', BROWSER: 'none', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.push(child);
  let out = '';
  let err = '';
  child.stdout!.on('data', (c: Buffer) => (out += c.toString()));
  const link = new Promise<{ port: number; token: string }>((resolve, reject) => {
    child.stderr!.on('data', (c: Buffer) => {
      err += c.toString();
      // The whole of what it says while starting ends with the line about waiting.
      const m = /http:\/\/127\.0\.0\.1:(\d+)\/\?t=([\w-]+)/.exec(err);
      if (m && /Waiting for an answer/.test(err)) resolve({ port: Number(m[1]), token: m[2]! });
    });
    child.once('exit', () => reject(new Error(`the command ended before printing a link:\n${err}`)));
  });
  link.catch(() => {});
  const done = new Promise<{ code: number | null; out: string; err: string }>((resolve) => child.once('close', (code) => resolve({ code, out, err })));
  return { child, link, err: () => err, done };
}
/** A call as the page makes it. */
function call(at: { port: number; token: string }, path: string, body: unknown, host?: string): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: at.port, path, method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': at.token, ...(host ? { host } : {}) } }, (res) => {
      let text = '';
      res.on('data', (c: Buffer) => (text += c.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

test('the command prints where the review is, waits, and prints the comments it is answered with', async () => {
  const repo = repository();
  const r = run(repo, ['--base', 'base', '--json']);
  const at = await r.link;
  assert.match(r.err(), /raven: review of "feature" \(2 files, \+2 -0 against base\)/);
  assert.match(r.err(), /on this machine/);
  assert.doesNotMatch(r.err(), /tailnet/);
  assert.match(r.err(), /Waiting for an answer in the browser\. Ctrl\+C ends the review without one\./);

  const opened = await call(at, '/api/open', { scope: 'all' });
  assert.equal(opened.status, 200);
  const id = String(opened.json.id);
  await call(at, '/api/rpc/comment.upsert', { changeSetId: id, anchor: { path: 'b.txt', side: 'new', line: 1 }, body: 'Is this file needed?' });
  assert.equal((await call(at, '/api/send', { changeSetId: id })).status, 200);

  const { code, out } = await r.done;
  assert.equal(code, 0);
  // Standard output is the answer and nothing else.
  const record = JSON.parse(out) as { decision: string; message: string; comments: Array<Record<string, unknown>>; review: Record<string, unknown> };
  assert.equal(record.decision, 'commented');
  assert.match(record.message, /^Review comments on the working tree \(against base\): 1 comment in 1 file\./);
  assert.match(record.message, /## b\.txt[\s\S]*Is this file needed\?/);
  assert.deepEqual(record.comments, [{ path: 'b.txt', line: 1, side: 'new', body: 'Is this file needed?', quote: 'new' }]);
  assert.deepEqual(record.review, { title: 'feature', base: 'base', head: 'the working tree', files: 2, additions: 2, deletions: 0 });
});

test('approval is one plain sentence, and an unanswered review says so with its own exit code', async () => {
  const repo = repository();
  const approved = run(repo, ['--base', 'base']);
  const at = await approved.link;
  const id = String((await call(at, '/api/open', {})).json.id);
  assert.equal((await call(at, '/api/approve', { changeSetId: id })).status, 200);
  assert.deepEqual(await approved.done.then(({ code, out }) => [code, out]), [0, 'The reviewer approved this change with no comments.\n']);

  // Stopped, as Ctrl+C or an agent host ending the command would.
  const stopped = run(repo, ['--base', 'base']);
  await stopped.link;
  stopped.child.kill('SIGINT');
  const s = await stopped.done;
  assert.equal(s.code, 3);
  assert.equal(s.out, "The review was stopped before it was answered. Run the command again to ask again: the reviewer's marks and comments are kept.\n");

  // Nobody answered in the time given.
  const late = run(repo, ['--base', 'base', '--wait', '0.01', '--json']);
  const l = await late.done;
  assert.equal(l.code, 3);
  assert.equal((JSON.parse(l.out) as { decision: string }).decision, 'none');
  assert.match(l.out, /Nobody answered the review within 0\.01 minutes/);
});

test('with --tailscale the page is published for as long as the review runs, and answers under that name', async () => {
  const repo = repository();
  const ts = fakeTailscale();
  const r = run(repo, ['--base', 'base', '--tailscale'], { PATH: `${ts.dir}:${process.env.PATH}` });
  const at = await r.link;
  const tailnet = `box.example.ts.net:${at.port}`;
  assert.ok(r.err().includes(`https://${tailnet}/?t=${at.token}\n    on your tailnet`), r.err());
  // Tailscale is asked to carry HTTPS on the same port to the page on this machine, in the foreground.
  assert.ok(readFileSync(ts.log, 'utf8').includes(`serve --https=${at.port} http://127.0.0.1:${at.port}\n`));
  // A request that came over the tailnet names the page by its tailnet address.
  assert.equal((await call(at, '/api/open', {}, tailnet)).status, 200);
  assert.equal((await call(at, '/api/open', {}, `other.example.ts.net:${at.port}`)).status, 403);
  const id = String((await call(at, '/api/open', {})).json.id);
  await call(at, '/api/approve', { changeSetId: id });
  assert.equal((await r.done).code, 0);
  assert.match(readFileSync(ts.log, 'utf8'), /\nstopped\n$/, 'the page is taken off the tailnet when the review ends');
});

test('when Tailscale will not publish, the review still opens on this machine and says why', async () => {
  const repo = repository();
  const ts = fakeTailscale('refuses');
  const r = run(repo, ['--base', 'base', '--tailscale'], { PATH: `${ts.dir}:${process.env.PATH}` });
  const at = await r.link;
  assert.match(r.err(), /Tailscale Serve would not publish the page, so it is not on your tailnet: serve config denied/);
  assert.doesNotMatch(r.err(), /on your tailnet\n/);
  assert.equal((await call(at, '/api/open', {})).status, 200);
  r.child.kill('SIGTERM');
  assert.equal((await r.done).code, 3);

  // The settings turn publishing on without a flag; --no-tailscale turns it off for one run.
  const home = mkdtempSync(join(scratch, 'cfg-'));
  mkdirSync(join(home, 'raven'));
  writeFileSync(join(home, 'raven', 'config.toml'), '[web]\ntailscale = true\n');
  const ok = fakeTailscale();
  const env = { PATH: `${ok.dir}:${process.env.PATH}`, XDG_CONFIG_HOME: home };
  const bySetting = run(repo, ['--base', 'base'], env);
  await bySetting.link;
  assert.match(bySetting.err(), /on your tailnet/);
  bySetting.child.kill('SIGINT');
  await bySetting.done;
  const off = run(repo, ['--base', 'base', '--no-tailscale'], env);
  await off.link;
  assert.doesNotMatch(off.err(), /tailnet/);
  off.child.kill('SIGINT');
  await off.done;
});

test('publishing says plainly why it cannot, and is not fooled by a link that is not to this machine', async () => {
  const env = (dir: string) => ({ PATH: `${dir}:/usr/bin:/bin` });
  const ok = fakeTailscale();
  const published = await publishOnTailnet(4321, { env: env(ok.dir) });
  assert.deepEqual([published.origin, published.host], ['https://box.example.ts.net:4321', 'box.example.ts.net:4321']);
  await published.stop();
  assert.match(readFileSync(ok.log, 'utf8'), /stopped\n$/);

  await assert.rejects(publishOnTailnet(4321, { env: { PATH: '/nonexistent' } }), /Tailscale is not installed where the review runs/);
  await assert.rejects(publishOnTailnet(4321, { env: env(fakeTailscale('stopped').dir) }), /Tailscale is not connected/);
  await assert.rejects(publishOnTailnet(4321, { env: env(fakeTailscale('refuses').dir) }), /would not publish the page.*serve config denied/);
  // Serve not turned on for the tailnet: it prints a link to turn it on and waits. That is not "up".
  const asks = fakeTailscale('asks');
  await assert.rejects(publishOnTailnet(4321, { env: env(asks.dir), timeoutMs: 600 }), /would not publish the page.*did not start in time/);
});

test('a browser is opened only where there is one', () => {
  assert.deepEqual(opener({ BROWSER: '/opt/code/helpers/browser.sh' }, 'linux'), ['/opt/code/helpers/browser.sh']);
  assert.deepEqual(opener({ DISPLAY: ':0' }, 'linux'), ['xdg-open']);
  assert.equal(opener({}, 'linux'), undefined, 'a machine with no screen: the printed link is the way in');
  assert.equal(opener({ BROWSER: 'none', DISPLAY: ':0' }, 'linux'), undefined, 'BROWSER=none says not to');
  assert.deepEqual(opener({}, 'darwin'), ['open']);
});
