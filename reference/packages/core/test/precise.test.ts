// Precise lookups through the engine, against the scripted server: the answer a language server gives
// laid over the review (what is changed, what is generated, what is outside the repository), and the
// reasons given when no server can answer.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaultSettings, type ServerSpec, type Settings } from '../src/config/config.ts';
import { ReviewEngine } from '../src/engine.ts';
import { fixture } from './fixture.ts';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));
const scratch = () => mkdtempSync(join(tmpdir(), 'raven-precise-'));
const stateRoot = scratch();

function settings(env: Record<string, string> = {}, lsp: Partial<Settings['lsp']> = {}, row: Partial<ServerSpec> = {}): Settings {
  const s = defaultSettings(join(scratch(), 'config.toml'));
  s.lsp = { ...s.lsp, environment: 'none', ...lsp, servers: [{ name: 'go', languages: ['go'], roots: ['go.mod'], commands: [[process.execPath, FAKE]], env, source: 'settings', ...row }] };
  return s;
}

const engines: ReviewEngine[] = [];
function engine(s: Settings) {
  const e = new ReviewEngine({ stateRoot, settings: s, lsp: { tickMs: 3_600_000 } });
  engines.push(e);
  return e;
}
after(async () => {
  await Promise.all(engines.map((e) => e.dispose()));
});

const SHAPE = 'package app\n\ntype Shape interface {\n\tArea() int\n}\n\nfunc Measure(s Shape) int {\n\treturn s.Area()\n}\n';
const SQUARE = 'package app\n\n// Square implements Shape\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(Square{2})\n}\n';

/** A repository whose last commit changes square.go and adds report.go; shape.go is untouched. */
function project() {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'shape.go': SHAPE, 'square.go': 'package app\n\ntype Square struct{ side int }\n', 'old.go': 'package app\n\nfunc legacy() int { return Measure(nil) }\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'square.go': SQUARE, 'report.go': 'package app\n\nfunc report() int {\n\treturn Measure(nil) + total()\n}\n' });
  return repo;
}
const at = (text: string, name: string) => {
  const lines = text.split('\n');
  const line = lines.findIndex((l) => l.includes(name));
  return { line: line + 1, col: lines[line]!.indexOf(name) };
};

test('a precise answer says where a name is defined, used and implemented, laid over the change', async () => {
  const repo = project();
  const e = engine(settings());
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const from = { path: 'square.go', ...at(SQUARE, 'Measure') };
  const answer = await e.precise(set.id, 'Measure', from, 10_000);
  assert.equal(answer.status, 'ready');
  assert.equal(answer.server, 'fake-lsp 1.0');
  const r = answer.result!;
  assert.equal(r.precision, 'precise');
  assert.equal(r.server, 'fake-lsp 1.0');
  assert.deepEqual(r.definitions.map((d) => [d.path, d.line, d.text, d.inChange]), [['shape.go', 7, 'func Measure(s Shape) int {', false]]);
  const { tokens, ...preview } = r.preview!;
  assert.deepEqual(preview, { path: 'shape.go', start: 7, lines: ['func Measure(s Shape) int {', '\treturn s.Area()', '}'] });
  // Its lines come with their colours, a line each (decision 0019).
  assert.equal(tokens?.lines.length, 3);
  // Uses: the line clicked first (same file), then the rest of the change, then what the change left alone.
  assert.deepEqual(r.references.map((x) => [x.path, x.line, x.changed, x.inChange]), [
    ['square.go', 7, true, true], ['old.go', 3, false, false], ['report.go', 4, true, true],
  ]);
  const { signatureTokens, ...hover } = r.hover!;
  assert.deepEqual(hover, { signature: 'func Measure(n int) error', doc: 'Measure does what its name says.' });
  assert.deepEqual(signatureTokens?.classes.slice(0, 2), ['tok-keyword', 'tok-variableName tok-definition']);
  assert.equal(r.implementations, undefined);
  assert.equal(r.outside, undefined);

  const shape = (await e.precise(set.id, 'Shape', { path: 'shape.go', ...at(SHAPE, 'Shape') }, 10_000)).result!;
  assert.deepEqual(shape.implementations?.map((i) => [i.path, i.line, i.text, i.changed]), [['square.go', 3, '// Square implements Shape', true]]);
  // Asking again is answered from what is kept, at once.
  const again = await e.precise(set.id, 'Measure', from);
  assert.equal(again.status, 'ready');
  assert.deepEqual(again.result, r);
  // The column is found on the line when the click did not carry one.
  const noCol = await e.precise(set.id, 'total', { path: 'report.go', line: 4 }, 10_000);
  assert.deepEqual(noCol.result!.definitions.map((d) => [d.path, d.line]), [['square.go', 6]]);
});

test('a server still reading the project leaves the answer pending, and it arrives when asked again', async () => {
  const repo = project();
  const e = engine(settings({ FAKE_LSP_LOAD_MS: '700' }));
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const from = { path: 'square.go', ...at(SQUARE, 'Measure') };
  const first = await e.precise(set.id, 'Measure', from, 250);
  assert.equal(first.status, 'pending');
  assert.equal(first.server, 'fake-lsp 1.0');
  assert.equal(first.note, 'Setting up workspace: Loading packages');
  const status = await e.lspStatus(set.id);
  assert.deepEqual(status.servers.map((s) => [s.name, s.state, s.note, s.folder]), [['go', 'loading', 'Setting up workspace: Loading packages', '.']]);
  const second = await e.precise(set.id, 'Measure', from, 10_000);
  assert.equal(second.status, 'ready');
  assert.equal(second.result!.definitions.length, 1);
});

test('reasons are given when no server can answer', async () => {
  const repo = project();
  const e = engine(settings({ FAKE_LSP_UNKNOWN: 'package' }));
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const removed = await e.precise(set.id, 'Square', { path: 'square.go', line: 3, side: 'old', col: 5 }, 1000);
  assert.deepEqual([removed.status, /removed code/.test(removed.note!)], ['unavailable', true]);
  assert.match((await e.precise(set.id, 'x', { path: 'square.go' })).note!, /needs the place/);
  assert.match((await e.precise(set.id, 'x', { path: 'README.md', line: 1 }, 1000)).note!, /No language server is set up for markdown files/);
  assert.match((await e.precise(set.id, 'Nowhere', { path: 'square.go', line: 7 }, 1000)).note!, /Nowhere is not on line 7 of square.go/);
  // A word the server knows nothing of: the text search answer stays.
  const nothing = await e.precise(set.id, 'package', { path: 'square.go', line: 1, col: 0 }, 10_000);
  assert.equal(nothing.status, 'unavailable');
  assert.match(nothing.note!, /fake-lsp 1.0 has nothing on package at this place/);

  // A review of a commit that is not checked out: the files on disk are not the files under review.
  repo.commit('third', { 'extra.go': 'package app\n\nfunc extra() int { return Measure(nil) }\n' });
  const behind = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD~1' });
  const off = await e.precise(behind.id, 'Measure', { path: 'square.go', ...at(SQUARE, 'Measure') }, 1000);
  assert.equal(off.status, 'unavailable');
  assert.match(off.note!, /which is not what is checked out in .*A language server reads the files in that folder/);
  assert.match((await e.lspStatus(behind.id, true)).note!, /not what is checked out/);

  const none = engine(settings({}, { enabled: false }));
  const closed = await none.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  assert.match((await none.precise(closed.id, 'Measure', { path: 'square.go', ...at(SQUARE, 'Measure') }, 1000)).note!, /turned off in the settings/);
  assert.deepEqual((await none.lspStatus(closed.id, true)).servers.map((s) => s.state), ['off']);
});

test('a review of uncommitted work asks about the text as it is on disk', async () => {
  const repo = project();
  const e = engine(settings());
  const edited = SQUARE.replace('func total() int {', 'func helper() int { return 1 }\n\nfunc total() int {').replace('Measure(Square{2})', 'Measure(Square{2}) + helper()');
  repo.write({ 'square.go': edited });
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'WORKTREE' });
  const r = (await e.precise(set.id, 'helper', { path: 'square.go', ...at(edited.slice(edited.indexOf('func total')), 'helper'), line: at(edited, '+ helper()').line }, 10_000)).result!;
  assert.deepEqual(r.definitions.map((d) => [d.path, d.line, d.changed]), [['square.go', 6, true]]);
});

test('a name defined outside the repository shows what it is part of and its source', async () => {
  const repo = project();
  const outside = join(scratch(), 'go', '1.27.4', 'src', 'bufio');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'scan.go'), '// NewScanner returns a new Scanner.\nfunc NewScanner(r int) int {\n\treturn r\n}\n');
  const text = 'package app\n\nfunc read() int {\n\treturn outside.NewScanner(1)\n}\n';
  repo.commit('reads', { 'read.go': text });
  const e = engine(settings({ FAKE_LSP_OUTSIDE: join(outside, 'scan.go') }));
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const r = (await e.precise(set.id, 'NewScanner', { path: 'read.go', ...at(text, 'NewScanner') }, 10_000)).result!;
  assert.deepEqual(r.definitions, []);
  assert.deepEqual(r.outside, { module: 'bufio', kind: 'std', certain: true, docs: 'https://docs.example/NewScanner' }, 'the page the server linked to wins over a guessed one');
  const { tokens, ...source } = r.outsideSource!;
  assert.deepEqual(source, { label: 'bufio/scan.go', line: 2, start: 1, lines: ['// NewScanner returns a new Scanner.', 'func NewScanner(r int) int {', '\treturn r', '}'] });
  assert.equal(tokens?.lines.length, 4);
  assert.deepEqual(r.references.map((x) => x.path), ['read.go']);
});

test('a generated sqlc method is answered with the query it comes from', async () => {
  const repo = project();
  const text = 'package app\n\nfunc load() int {\n\treturn GetUser(1)\n}\n';
  repo.commit('queries', {
    'load.go': text,
    'store/repo/queries.sql.go': '// Code generated by sqlc. DO NOT EDIT.\npackage repo\n\nfunc GetUser(id int) int {\n\treturn id\n}\n',
    'store/queries.sql': '-- name: GetUserByEmail :one\nSELECT 1;\n\n-- name: GetUser :one\nSELECT * FROM users WHERE id = $1;\n',
    'audit/queries.sql': '-- name: GetUser :one\nSELECT * FROM audit_users WHERE id = $1;\n',
  });
  const e = engine(settings());
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const r = (await e.precise(set.id, 'GetUser', { path: 'load.go', ...at(text, 'GetUser') }, 10_000)).result!;
  // The query beside the generated code first, then a same-named one elsewhere, then the generated method.
  assert.deepEqual(r.definitions.map((d) => [d.path, d.line, d.generated]), [['store/queries.sql', 4, false], ['audit/queries.sql', 1, false], ['store/repo/queries.sql.go', 4, true]]);
  assert.equal(r.preview!.path, 'store/queries.sql');

  // Reached through an interface: the definition is the hand-written interface method, the generated
  // method is what implements it, and the query still comes first.
  // (The scripted server knows a definition by a line that starts with func, so the method is written that way.)
  const users = 'package app\n\ntype Users interface {\nfunc FindUser(id int) int\n}\n\nfunc find(u Users) int {\n\treturn u.FindUser(1)\n}\n';
  repo.commit('interface', {
    'users.go': users,
    'store/repo/users.sql.go': '// Code generated by sqlc. DO NOT EDIT.\npackage repo\n\n// implements FindUser\n',
    'store/users.sql': '-- name: FindUser :one\nSELECT 1;\n',
  });
  const next = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const viaInterface = (await e.precise(next.id, 'FindUser', { path: 'users.go', line: at(users, 'u.FindUser').line }, 10_000)).result!;
  assert.deepEqual(viaInterface.definitions.map((d) => [d.path, d.line]), [['store/users.sql', 1], ['users.go', 4]]);
  assert.deepEqual(viaInterface.implementations?.map((d) => [d.path, d.generated]), [['store/repo/users.sql.go', true]]);
});

test('status lists the servers a change needs, and starting them loads the project ahead of the first lookup', async () => {
  const repo = project();
  const log = join(scratch(), 'log');
  const s = settings({ FAKE_LSP_LOG: log });
  s.problems.push('lsp.colour is not a setting this version knows');
  const e = engine(s);
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const before = await e.lspStatus(set.id);
  assert.equal(before.enabled, true);
  assert.deepEqual(before.servers, [{ name: 'go', languages: ['go'], files: 2, state: 'idle' }]);
  assert.deepEqual(before.settings.problems, ['lsp.colour is not a setting this version knows']);
  assert.equal(before.settings.exists, false);
  assert.equal(before.used, 0);
  await e.lspStatus(set.id, true);
  let now = await e.lspStatus(set.id);
  // A server that reports no work of its own counts as loading for its first few seconds.
  for (let i = 0; i < 240 && now.servers[0]!.state !== 'ready'; i++) {
    await new Promise((r) => setTimeout(r, 50));
    now = await e.lspStatus(set.id);
  }
  assert.deepEqual([now.servers[0]!.state, now.servers[0]!.product, now.servers[0]!.folder], ['ready', 'fake-lsp 1.0', '.']);
  const { readFileSync } = await import('node:fs');
  for (let i = 0; i < 40 && !readFileSync(log, 'utf8').includes('didOpen'); i++) await new Promise((r) => setTimeout(r, 25));
  const opened = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method: string; uri?: string }).filter((m) => m.method === 'textDocument/didOpen');
  assert.equal(opened.length, 1, 'one file is given to the server so it loads the project');
  assert.match(opened[0]!.uri!, /\/(square|report)\.go$/);
});

test("the person's answer about a repository's own tools starts its server, and is kept for the repository", async () => {
  const repo = project();
  const { chmodSync, mkdirSync } = await import('node:fs');
  mkdirSync(join(repo.dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(repo.dir, 'node_modules', '.bin', 'own-lsp'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}"\n`);
  chmodSync(join(repo.dir, 'node_modules', '.bin', 'own-lsp'), 0o755);
  repo.write({ '.gitignore': 'node_modules\n' });
  repo.commit('ignore');
  const state = scratch();
  const make = () => {
    const s = settings({}, {}, { commands: [['own-lsp']] });
    const e = new ReviewEngine({ stateRoot: state, settings: s, lsp: { tickMs: 3_600_000, env: { PATH: '/usr/bin:/bin' } } });
    engines.push(e);
    return e;
  };
  const e = make();
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
  const from = { path: 'square.go', ...at(SQUARE, 'Measure') };
  const refused = await e.precise(set.id, 'Measure', from, 10_000);
  assert.deepEqual([refused.status, refused.own], ['unavailable', 'own-lsp']);
  assert.match(refused.note!, /This repository has its own own-lsp installed, which is not run until you allow/);
  const before = await e.lspStatus(set.id);
  assert.deepEqual(before.servers.map((s) => [s.state, s.own]), [['missing', 'own-lsp']]);
  assert.deepEqual([before.trust.allowed, before.trust.by], [false, undefined]);
  assert.ok(before.trust.repository.endsWith(repo.dir.split('/').pop()!));
  assert.deepEqual(await e.allowedRepositories(), []);

  // Allowed: the server starts, and the lookup that was refused is answered.
  const after = await e.setTrust(set.id, true);
  assert.deepEqual([after.trust.allowed, after.trust.by], [true, 'choice']);
  const answer = await e.precise(set.id, 'Measure', from, 10_000);
  assert.equal(answer.status, 'ready', answer.note);
  assert.equal(answer.result!.definitions[0]!.path, 'shape.go');
  assert.equal((await e.allowedRepositories()).length, 1);

  // A worktree of the same repository, made later and somewhere else, is covered by the same answer:
  // another engine (as after a restart) reads it from the state folder.
  const { realpathSync } = await import('node:fs');
  const tree = join(realpathSync(scratch()), 'later-worktree');
  repo.git('worktree', 'add', '--quiet', '--detach', tree);
  const again = make();
  const there = await again.open({ dir: tree, base: 'base', head: 'HEAD' });
  assert.deepEqual([(await again.lspStatus(there.id)).trust.allowed, (await again.lspStatus(there.id)).trust.by], [true, 'choice']);
  // It has no node_modules of its own, so the main checkout's server serves it.
  const elsewhere = await again.precise(there.id, 'Measure', from, 10_000);
  assert.equal(elsewhere.status, 'ready', elsewhere.note);

  // No longer allowed: the server stops, and lookups say what would bring it back.
  const stopped = await e.setTrust(set.id, false);
  assert.equal(stopped.trust.allowed, false);
  const back = await e.precise(set.id, 'Measure', from, 10_000);
  assert.deepEqual([back.status, back.own], ['unavailable', 'own-lsp']);
  assert.equal((await again.lspStatus(there.id)).trust.allowed, false, 'for every worktree');
});

test('the settings file is read again when it changes, and servers restart under the new settings', async () => {
  const repo = project();
  const file = join(scratch(), 'config.toml');
  const write = (mode: string) => writeFileSync(file, `[lsp]\nenvironment = "none"\n\n[lsp.servers.go]\ncommand = ["${process.execPath}", "${FAKE}"]\nenv = { FAKE_LSP_MODE = "${mode}" }\n`);
  write('ok');
  const prior = process.env.RAVEN_CONFIG;
  process.env.RAVEN_CONFIG = file;
  const e = new ReviewEngine({ stateRoot, lsp: { tickMs: 3_600_000 } });
  engines.push(e);
  try {
    const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });
    const from = { path: 'square.go', ...at(SQUARE, 'Measure') };
    const first = await e.precise(set.id, 'Measure', from, 10_000);
    assert.equal(first.result!.hover?.signature, 'func Measure(n int) error');
    assert.match((await e.lspStatus(set.id)).settings.file, /config\.toml$/);
    // The person edits the file: the next lookup, a moment later, runs under it.
    await new Promise((r) => setTimeout(r, 2100));
    write('no-hover');
    const next = await e.precise(set.id, 'total', { path: 'report.go', line: 4 }, 10_000);
    assert.equal(next.status, 'ready');
    assert.equal(next.result!.hover, undefined);
  } finally {
    if (prior === undefined) delete process.env.RAVEN_CONFIG;
    else process.env.RAVEN_CONFIG = prior;
  }
});
