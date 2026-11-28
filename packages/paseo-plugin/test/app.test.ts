// The review app the panel mounts (decision 0015): built ahead of time for it, it has to import
// nothing (Paseo supplies its own React, and the app carries Redact); a directory install says what
// to run when it is missing; and the npm package carries it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPanelApp, whatItImports } from '../../../scripts/build-paseo-app.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'raven-panel-app-'));

test('the panel app is one module that exports mountReview and imports nothing', async () => {
  const app = await buildPanelApp();
  assert.equal(whatItImports(app.text), null);
  const { imports, exports } = new Bun.Transpiler({ loader: 'js' }).scan(app.text);
  assert.deepEqual(imports, []);
  assert.deepEqual(exports, ['mountReview']);
  // Its stylesheet is inside it, and Redact stands in for React.
  assert.ok(app.text.includes('raven-app-style'));
  assert.ok(app.files.some((f) => f.includes('/node_modules/@tanstack/redact/')), 'built with Redact');
  assert.ok(!app.files.some((f) => /\/node_modules\/react(-dom)?\//.test(f)), 'not with React');
});

test('a module that imports something, or exports something else, is refused', () => {
  assert.match(whatItImports('import { useState } from "react"; export function mountReview() {}')!, /^imports react/);
  assert.match(whatItImports('export function mountReview() { return import("./more.js"); }')!, /^imports \.\/more\.js \(dynamic-import\)/);
  assert.match(whatItImports('export function mount() {}')!, /not mountReview/);
});

test('a directory install with the app not built says, where the review would be, what to run', () => {
  const web = readFileSync(join(ROOT, 'packages/paseo-plugin/client/web.ts'), 'utf8');
  assert.match(web, /require\('\.\/review-app\.js'\)/);
  assert.match(web, /run `bun run build:paseo-app`, then `paseo plugin reload raven`/);
  // The file is the developer's, and is never committed.
  assert.match(readFileSync(join(ROOT, 'packages/paseo-plugin/.gitignore'), 'utf8'), /^\/client\/review-app\.js$/m);
});

test('the npm package carries the app, and the notices of what the app is built from', () => {
  const out = join(scratch, 'package');
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts/build-paseo-plugin.ts'), '--out', out], { cwd: scratch, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const client = readFileSync(join(out, 'client/index.js'), 'utf8');
  const notices = readFileSync(join(out, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  assert.ok(client.includes('raven-app-style'));
  // The app is in the bundle: nothing is left to require.
  assert.doesNotMatch(client, /require\(["']\.\/review-app\.js["']\)/);
  for (const name of ['@tanstack/redact', '@tanstack/react-router', '@ui-sdk/react', '@stylexjs/stylex']) assert.match(notices, new RegExp(`^- ${name} `, 'm'));
});
