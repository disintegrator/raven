// The browser scripts built from source are kept on disk (bundle.ts), and used again only while
// everything they were built from reads as it did.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildBrowser, cachedBuild, SOURCE_CACHE, type BrowserEntry, type BuildCache } from '../src/bundle.ts';

const scratch = mkdtempSync(join(tmpdir(), 'raven-bundle-'));

test('a script kept is used again until a file it was built from, or how it is built, changes', async () => {
  const dir = mkdtempSync(join(scratch, 'cache-'));
  const source = join(scratch, 'app.ts');
  writeFileSync(source, 'one');
  let settings = 'redact';
  const builds: string[] = [];
  const cache: BuildCache = {
    dir,
    settings: () => settings,
    build: async (entry: BrowserEntry) => {
      const text = `${entry}: ${readFileSync(source, 'utf8')}`;
      builds.push(text);
      return { text, files: [source] };
    },
  };
  assert.equal(await cachedBuild('main', cache), 'main: one');
  assert.equal(await cachedBuild('main', cache), 'main: one');
  assert.deepEqual(builds, ['main: one'], 'built once');
  // Each entry is kept apart.
  assert.equal(await cachedBuild('viewer', cache), 'viewer: one');

  // An edit to a file it holds.
  writeFileSync(source, 'two');
  assert.equal(await cachedBuild('main', cache), 'main: two');
  assert.equal(await cachedBuild('main', cache), 'main: two');
  // A change in how it is built.
  settings = 'react';
  assert.equal(await cachedBuild('main', cache), 'main: two');
  // A file it was built from that has gone.
  rmSync(source);
  writeFileSync(source, 'three');
  assert.equal(await cachedBuild('main', cache), 'main: three');
  // What is kept and cannot be read is built again.
  writeFileSync(join(dir, 'main.json'), '{ not json');
  assert.equal(await cachedBuild('main', cache), 'main: three');
  assert.deepEqual(builds, ['main: one', 'viewer: one', 'main: two', 'main: two', 'main: three', 'main: three']);
});

test("the page's script is kept with the app's source among what it was built from: an edit to the app builds it again", async () => {
  const dir = mkdtempSync(join(scratch, 'cache-'));
  let builds = 0;
  const cache: BuildCache = { ...SOURCE_CACHE, dir, build: (entry) => (builds++, buildBrowser(entry)) };
  const text = await cachedBuild('main', cache);
  assert.equal(await cachedBuild('main', cache), text);
  assert.equal(builds, 1);
  const kept = JSON.parse(readFileSync(join(dir, 'main.json'), 'utf8')) as { files: Record<string, string> };
  const app = fileURLToPath(new URL('../../ui/src/app/mount.tsx', import.meta.url));
  const files = Object.keys(kept.files);
  assert.ok(files.includes(app), "the app's own files");
  assert.ok(files.includes(fileURLToPath(new URL('../src/web/main.ts', import.meta.url))), 'the entry');
  assert.ok(files.some((f) => f.includes('/node_modules/@tanstack/redact/')), 'and the packages it is built from');
  // As if mount.tsx had been edited since: what is kept no longer matches it.
  kept.files[app] = 'what it held before';
  writeFileSync(join(dir, 'main.json'), JSON.stringify(kept));
  assert.equal(await cachedBuild('main', cache), text);
  assert.equal(builds, 2);
});
