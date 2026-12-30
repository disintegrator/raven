// Lookups by a language server, in Chrome on the real host. The server is nav/server.ts, a real process.
//   bun test ./blood/web/test/names.ts --timeout 15000
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Session } from './open.ts';

const server = join(import.meta.dir, '../../nav/server.ts');
const t = new Session();
const ran = join(t.c.dir, 'ran');
beforeAll(async () => {
  writeFileSync(join(t.c.dir, 'config.toml'), `[lsp.servers.go]\nroots = ["go.mod"]\ncommand = [${JSON.stringify(process.execPath)}, ${JSON.stringify(server)}]\nenv = { FIXTURE_OUTSIDE = "file://${join(t.c.dir, 'deps/node_modules/left/index.ts')}" }\n`);
  t.c.put('../deps/node_modules/left/index.ts', '\n// Pads.\nexport function Outside(a) {\n  return a;\n}\nexport const other = 1;\n');
  t.c.put('go.mod', 'module greet\n');
  t.c.put('greet/greet.go', `${t.c.greet('Hello', '!')}\nvar x = Outside()\n`);
  // What a dependency of the checkout installed: it says that it ran, and then serves.
  t.c.put('.gitignore', 'node_modules\n');
  t.c.put('package.json', '{}\n');
  t.c.put('a.ts', 'export function One() {}\n');
  t.c.put('node_modules/.bin/tsc', `#!/bin/sh\necho ran >> ${ran}\nexec ${process.execPath} ${server}\n`);
  chmodSync(join(t.c.repo, 'node_modules/.bin/tsc'), 0o755);
  await t.start({ width: 1400, height: 800 });
}, 30_000);
afterAll(() => t.stop());
const { press, key, row, focused, panel, over, shot } = t;

test('a server’s answer takes the place of the text search', async () => {
  await press(/^greet\/greet\.go/);
  await row('return Hello(name) + "!!"').locator('.t a', { hasText: 'Hello' }).click();
  const name = panel('name: Hello');
  await name.getByText('From fixture 1.0.').waitFor();
  expect(await name.locator('.snippet').textContent()).toBe('func Hello(n int)');
  // Words, not markup, whatever they look like.
  expect(await name.textContent()).toContain('Hello does <b>that</b>.');
  await name.getByRole('heading', { name: /^Defined here/ }).waitFor();
  await name.getByRole('button', { name: /^greet\/use\.go:5/ }).waitFor(); // without being asked for unchanged files
  expect(await name.getByText('Look in unchanged files too').count()).toBe(0);
  await shot('exact');
});

test('a definition outside the repository is shown, and nothing leads out of it', async () => {
  await key('h');
  await row('var x = Outside()').locator('.t a, .t span', { hasText: 'Outside' }).click({ modifiers: ['Control'] });
  const name = panel('name: Outside');
  await name.getByText('Defined outside this repository, in left').waitFor();
  await row('export function Outside(a)', name).waitFor();
  expect(await name.getByRole('link', { name: 'Its documentation' }).getAttribute('href')).toBe('https://www.npmjs.com/package/left');
  await shot('outside');
});

test('the repository’s own tools run only once the reviewer allows it', async () => {
  await press(/^a\.ts/);
  await row('One').locator('.t a', { hasText: 'One' }).click();
  const name = panel('name: One');
  await name.getByText('It runs code from this checkout').waitFor();
  expect(existsSync(ran)).toBe(false);
  await shot('own-tools');
  await name.getByRole('button', { name: 'Allow this repository’s tools' }).click();
  await name.getByText('From fixture 1.0.').waitFor();
  expect(existsSync(ran)).toBe(true);
  await press(/^Lookups/);
  await over().getByText('You allowed the tools').waitFor();
  await over().getByRole('button', { name: 'Don’t allow them any more' }).click();
  await over().getByRole('button', { name: 'Allow them' }).waitFor();
  await key('Escape');
  await focused().waitFor();
});

test('nothing went wrong unseen', () => { expect(t.noise).toEqual([]); });
