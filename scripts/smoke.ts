// A release on a machine with Git but no Blood, Bun, Node, Raven checkout, page or skill beside it.
// Run on each target, not just the one that collects the release.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const binary = process.argv[2];
if (!binary) throw new Error('usage: bun scripts/smoke.ts DIST-BINARY');
const git = Bun.which('git');
assert(git, 'Git is required');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'raven-release-')));
try {
  const bin = join(home, 'bin');
  const raven = join(bin, 'raven');
  const repo = join(home, 'a checkout');
  const shared = join(home, 'review.html');
  mkdirSync(bin);
  symlinkSync(git, join(bin, 'git'));
  copyFileSync(binary, raven);
  chmodSync(raven, 0o755);
  const env = {
    HOME: home, PATH: bin, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config'), BROWSER: 'none',
  };
  const run = (command: string, ...args: string[]) => execFileSync(command, args, {
    cwd: home, env, timeout: 30_000, encoding: 'utf8', maxBuffer: 8 << 20,
  });
  run(git, 'init', '-q', '-b', 'main', repo);
  const source = join(repo, 'a.go');
  writeFileSync(source, 'package a\n');
  run(git, '-C', repo, 'add', '.');
  run(git, '-C', repo, '-c', 'user.name=A', '-c', 'user.email=a@example.org', 'commit', '-qm', 'first');
  const head = 'package a\n\nfunc Name() string { return "</script>" }\n';
  writeFileSync(source, head);
  const target = ['--repo', repo, '--base', 'main'];
  const snapshot = JSON.parse(run(raven, 'snapshot', ...target));
  assert.equal(snapshot.contents[0].head, head);
  assert.equal(snapshot.change.files[0].path, 'a.go');
  run(raven, 'share', ...target, '--out', shared);
  const html = readFileSync(shared, 'utf8');
  assert(!html.includes(home), 'the shared review leaks a local path');
  assert(html.includes("default-src 'none'"), 'the shared file must not reach the network');
  assert(html.includes("'wasm-unsafe-eval'"), 'the shared file must allow Wasm compilation');
  assert(/'sha256-[A-Za-z0-9+/=]+'/.test(html), 'missing script hash');
  assert(html.includes('AGFzbQ'), 'no embedded Wasm');
  assert(html.includes('UNICODE LICENSE V3'), 'missing Unicode license');
  assert(!html.includes('<!--raven:data-->'));
  const elements = [...html.matchAll(/<script type="application\/json" id="raven-data">([^<]+)<\/script>/g)];
  assert.equal(elements.length, 1);
  const data = JSON.parse(elements[0]![1]!);
  assert.equal(data.format, 'raven.share');
  assert.equal(data.version, 1);
  assert.equal(data.contents[0].head, head);
  assert.equal(data.change.review_id, data.key);
  console.log(`${run(raven, '--version').trim()}: snapshot and self-contained offline review OK`);
} finally {
  rmSync(home, { recursive: true, force: true });
}
