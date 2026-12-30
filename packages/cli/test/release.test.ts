// What a release carries: a binary serves the browser scripts built into it, the notices list what
// those scripts are built from (and not what builds them), and a binary built for this machine, run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fixture } from '../../core/test/fixture.ts';
import { browserScript } from '../src/bundle.ts';
import embedded from '../src/web/embedded.ts';
import { bundledFiles, noticesFor } from '../../../scripts/notices.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'raven-release-'));

/** Runs with the scripts of a binary in place of web/embedded.ts, then puts it back as it was. */
async function asBinary(scripts: typeof embedded, run: () => Promise<void>) {
  const was = { ...embedded };
  Object.assign(embedded, scripts);
  try {
    await run();
  } finally {
    for (const key of Object.keys(embedded) as (keyof typeof embedded)[]) delete embedded[key];
    Object.assign(embedded, was);
  }
}

test('a binary serves the scripts built into it, and builds nothing', async () => {
  await asBinary({ main: 'the page', viewer: 'the file' }, async () => {
    assert.equal(await browserScript('main'), 'the page');
    assert.equal(await browserScript('viewer'), 'the file');
  });
});

test('the notices of a release list the packages built into it, and nothing of what builds the app', async () => {
  const notices = noticesFor(ROOT, await bundledFiles(ROOT));
  const names = notices.map((n) => n.name);
  // The command line's own, and what the app is built from.
  for (const name of ['smol-toml', '@modelcontextprotocol/server', '@tanstack/redact', '@tanstack/react-router', '@tanstack/react-query', '@tanstack/react-form', '@ui-sdk/core', '@ui-sdk/react', '@stylexjs/stylex']) {
    assert.ok(names.includes(name), `${name} in the release`);
  }
  // Redact stands in for React, and what builds the app is no part of it.
  for (const name of ['react', 'react-dom', 'vite', 'rolldown', '@stylexjs/unplugin', '@tanstack/router-plugin']) assert.ok(!names.includes(name), `${name} not in the release`);
  // A package that ships no license file has its text kept by hand (scripts/licenses).
  const stylex = notices.find((n) => n.name === '@stylexjs/stylex')!;
  assert.match(stylex.text, /^MIT License\n\nCopyright \(c\) Meta Platforms/);
  assert.match(stylex.source!, /github\.com\/facebook\/stylex/);
});

const HOST = `${process.platform}-${process.arch}`;
const binaryTarget = ({ 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64', 'darwin-arm64': 'darwin-arm64' } as Record<string, string>)[HOST];

test('a binary has the review app in what it shares, and runs with no source beside it', { skip: binaryTarget ? false : `no release binary for ${HOST}` }, () => {
  // Absolute, and outside the repository: that is where it lands.
  const out = join(scratch, 'dist');
  const env = { ...process.env } as Record<string, string>;
  delete env.NODE_ENV;
  const build = spawnSync(process.execPath, [join(ROOT, 'scripts/reference-build.ts'), '--target', binaryTarget!, '--out', out], { cwd: scratch, env, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  assert.match(build.stdout, /built the browser scripts: page \d+ KB, shared file \d+ KB/);
  const notices = readFileSync(join(out, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.match(notices, /^- @tanstack\/redact /m);
  assert.match(notices, /^- @ui-sdk\/react /m);

  const repo = fixture();
  repo.commit('first', { 'a.go': 'package app\n\nfunc One() int { return 1 }\n' });
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('second', { 'a.go': 'package app\n\nfunc One() int { return 1 }\n\nfunc Two() int { return 2 }\n' });
  const home = join(scratch, 'home');
  mkdirSync(join(home, 'config', 'raven'), { recursive: true });
  const shared = join(scratch, 'shared.html');
  const share = spawnSync(join(out, `raven-${binaryTarget}`), ['share', repo.dir, '--base', 'main', '--no-pr', '--out', shared], {
    cwd: home,
    encoding: 'utf8',
    env: { ...env, HOME: home, XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), BROWSER: 'none' },
  });
  repo.cleanup();
  assert.equal(share.status, 0, share.stderr);
  const file = readFileSync(shared, 'utf8');
  // The app's stylesheet goes into the page with it.
  assert.ok(file.includes('raven-app-style'), 'the shared file has the review app');
});
