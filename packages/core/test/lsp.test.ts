// The language-server layer against a scripted server (fake-lsp.mjs): framing, starting, falling back
// to the next command, staying up when a server does not, the memory budget, and what a repository
// can and cannot decide about what runs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultSettings, type ServerSpec, type Settings } from '../src/config/config.ts';
import { ask, hoverOf, outsidePlace, places } from '../src/lsp/ask.ts';
import { Broker, Unavailable } from '../src/lsp/broker.ts';
import { treeMemory } from '../src/lsp/guard.ts';
import { findCommands, ownToolFolders, projectEnvironment, projectRoot, which } from '../src/lsp/resolve.ts';
import { Connection } from '../src/lsp/rpc.ts';
import { TrustStore } from '../src/lsp/trust.ts';
import { fixture } from './fixture.ts';

const FAKE = fileURLToPath(new URL('./fake-lsp.mjs', import.meta.url));
const scratch = () => mkdtempSync(join(tmpdir(), 'raven-lsp-'));

function settings(servers: Array<Partial<ServerSpec> & { name: string }>, lsp: Partial<Settings['lsp']> = {}): Settings {
  const s = defaultSettings(join(scratch(), 'config.toml'));
  s.lsp = {
    ...s.lsp, environment: 'none', ...lsp,
    servers: servers.map((row) => ({ languages: ['go'], roots: ['go.mod'], commands: [[process.execPath, FAKE]], source: 'settings', ...row })),
  };
  return s;
}

const brokers: Broker[] = [];
function broker(s: Settings, options: ConstructorParameters<typeof Broker>[1] = {}) {
  const b = new Broker(s, { tickMs: 3_600_000, ...options });
  brokers.push(b);
  return b;
}
after(async () => {
  await Promise.all(brokers.map((b) => b.dispose()));
});

/** A repository with a small project the fake server can answer about. */
function project() {
  const repo = fixture();
  repo.commit('first', {
    'go.mod': 'module example.test/app\n',
    'shape.go': 'package app\n\ntype Shape interface {\n\tArea() int\n}\n\nfunc Measure(s Shape) int {\n\treturn s.Area()\n}\n',
    'square.go': 'package app\n\n// Square implements Shape\ntype Square struct{ side int }\n\nfunc total() int {\n\treturn Measure(Square{2}) + Measure(Square{3})\n}\n',
  });
  return { repo, place: { root: repo.dir, homes: [repo.dir] } };
}
const uriOf = (dir: string, path: string) => pathToFileURL(join(dir, path)).href;
const logged = (file: string) => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { method: string; [k: string]: unknown });

test('messages are read whole however the bytes arrive', async () => {
  const fromServer = new PassThrough();
  const toServer = new PassThrough();
  const got: string[] = [];
  const conn = new Connection(fromServer, toServer, {
    request: (method) => (method === 'ping' ? 'pong' : null),
    notification: (method, params) => void got.push(`${method}:${JSON.stringify(params)}`),
    broken: (reason) => { got.push(`broken:${reason}`); conn.close(reason); },
  });
  const frame = (m: unknown) => { const b = Buffer.from(JSON.stringify(m)); return Buffer.concat([Buffer.from(`Content-Length: ${b.length}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n`), b]); };
  const big = 'é'.repeat(200_000); // two bytes each: lengths are bytes, not characters
  const bytes = Buffer.concat([frame({ jsonrpc: '2.0', method: 'a', params: 1 }), frame({ jsonrpc: '2.0', method: 'b', params: big }), frame({ jsonrpc: '2.0', id: 9, method: 'ping' })]);
  // Fed three bytes short of one message at a time, then one byte at a time across a header.
  for (let i = 0; i < bytes.length; i += 70_001) fromServer.write(bytes.subarray(i, i + 70_001));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got.map((g) => g.slice(0, 11)), ['a:1', `b:"${'é'.repeat(8)}`]);
  // The answer to the server's own request went out, framed.
  const sent = toServer.read() as Buffer;
  assert.match(sent.toString(), /Content-Length: \d+\r\n\r\n\{"jsonrpc":"2.0","id":9,"result":"pong"\}/);
  const pending = conn.request('slow', {});
  fromServer.end();
  await assert.rejects(pending, /closed its output/);
  await assert.rejects(conn.request('more', {}), /closed its output/);
  assert.equal(got.at(-1), 'broken:the server closed its output');
});

test('a server starts for a file, is told the text under review, and answers', async () => {
  const { repo, place } = project();
  const log = join(scratch(), 'log');
  const b = broker(settings([{ name: 'go', env: { FAKE_LSP_LOG: log }, options: { tags: ['integration'] }, settings: { fake: { depth: 3 } } }]));
  assert.deepEqual(b.status(), []);
  const { session, language } = await b.acquire(place, 'square.go');
  assert.equal(language, 'go');
  assert.equal(session.product, 'fake-lsp 1.0');
  assert.equal(session.folder, repo.dir);
  // The text under review differs from the disk: the server must answer about the text it is given.
  const text = readFileSync(join(repo.dir, 'square.go'), 'utf8').replace('func total()', '\nfunc total()');
  session.open(uriOf(repo.dir, 'square.go'), 'go', text);
  const line = text.split('\n').findIndex((l) => l.includes('return Measure'));
  const answers = await ask(session, uriOf(repo.dir, 'square.go'), line, text.split('\n')[line]!.indexOf('Measure'));
  assert.deepEqual(answers.definitions, [{ uri: uriOf(repo.dir, 'shape.go'), line: 6, character: 5 }]);
  assert.deepEqual(answers.references.map((r) => r.line), [line]);
  assert.equal(answers.hover?.signature, 'func Measure(n int) error');
  assert.equal(answers.hover?.doc, 'Measure does what its name says.');
  assert.equal(answers.hover?.link, 'https://docs.example/Measure');
  assert.deepEqual(answers.failed, []);
  const shape = await ask(session, uriOf(repo.dir, 'shape.go'), 2, 5);
  assert.deepEqual(shape.implementations.map((p) => [p.uri, p.line]), [[uriOf(repo.dir, 'square.go'), 2]], 'the implementer, from the open text');
  assert.equal(b.status()[0]!.state, 'ready');
  assert.equal(b.status()[0]!.command, process.execPath);

  // Asking again with the same text sends nothing; a changed text is sent as a change.
  session.open(uriOf(repo.dir, 'square.go'), 'go', text);
  session.open(uriOf(repo.dir, 'square.go'), 'go', `${text}\n`);
  await session.request('textDocument/hover', { textDocument: { uri: uriOf(repo.dir, 'square.go') }, position: { line: 0, character: 0 } });
  const messages = logged(log);
  assert.deepEqual(messages.filter((m) => m.method.startsWith('textDocument/did')).map((m) => m.method), ['textDocument/didOpen', 'textDocument/didChange']);
  assert.deepEqual(messages.find((m) => m.method === 'initialize')!.options, { tags: ['integration'] });
  // The server asked for its settings by section, with a dotted path, and for one nobody set.
  assert.deepEqual(messages.find((m) => m.method === 'configuration-answer')!.result, [{ depth: 3 }, 3, null]);
  // A second file of the same project uses the same server.
  assert.equal((await b.acquire(place, 'shape.go')).session, session);
});

test('the next command is tried when the first will not start, and both failing is said plainly', async () => {
  const { place } = project();
  const b = broker(settings([{ name: 'go', commands: [[process.execPath, FAKE, '--old'], [process.execPath, FAKE]], env: { FAKE_LSP_MODE: 'ok' } }]));
  // One row cannot give two commands different environments, so the first is a script that exits.
  const early = join(scratch(), 'early.mjs');
  writeFileSync(early, "process.stderr.write(\"error TS5023: Unknown compiler option '--lsp'.\\n\"); process.exit(1);\n");
  const two = broker(settings([{ name: 'go', commands: [[process.execPath, early], [process.execPath, FAKE]] }]));
  const { session } = await two.acquire(place, 'shape.go');
  assert.deepEqual(session.command.command, [process.execPath, FAKE]);
  assert.ok((await b.acquire(place, 'shape.go')).session.running);

  const none = broker(settings([{ name: 'go', commands: [[process.execPath, early]] }]));
  await assert.rejects(none.acquire(place, 'shape.go'), (err: Error) => err instanceof Unavailable && /did not start/.test(err.message) && /Unknown compiler option/.test(err.message));
  assert.equal(none.status()[0]!.state, 'failed');
  // It is not started again for every lookup that follows.
  await assert.rejects(none.acquire(place, 'shape.go'), Unavailable);
});

test('a command that is not installed says so, and names the settings file', async () => {
  const { place } = project();
  const s = settings([{ name: 'go', commands: [['gopls-that-is-not-installed']] }]);
  const b = broker(s, { env: { PATH: '/usr/bin:/bin' } });
  await assert.rejects(b.acquire(place, 'shape.go'), (err: Error) => {
    assert.ok(err instanceof Unavailable);
    assert.match(err.message, /gopls-that-is-not-installed was not found on the PATH/);
    assert.match(err.message, /\[lsp\.servers\.go\]/);
    assert.ok(err.message.includes('config.toml'));
    return true;
  });
  assert.equal(b.status()[0]!.state, 'missing');
  await assert.rejects(b.acquire(place, 'README.md'), /No language server is set up for markdown files/);
  await assert.rejects(b.acquire(place, 'data.bin'), /No language server is set up for this kind of file/);
  const off = broker(settings([{ name: 'go' }], { enabled: false }));
  await assert.rejects(off.acquire(place, 'shape.go'), /turned off/);
});

test('a server that never answers is given up on', async () => {
  const { place } = project();
  const b = broker(settings([{ name: 'go', env: { FAKE_LSP_MODE: 'never-ready' } }]), { startTimeoutMs: 300 });
  const started = Date.now();
  await assert.rejects(b.acquire(place, 'shape.go'), /did not answer within/);
  assert.ok(Date.now() - started < 5000);
  assert.equal(b.status()[0]!.state, 'failed');
});

test('a server that dies mid-question fails that question only, and one that keeps dying is left alone', async () => {
  const { repo, place } = project();
  const b = broker(settings([{ name: 'go', env: { FAKE_LSP_MODE: 'crash-on-request' } }]));
  const uri = uriOf(repo.dir, 'shape.go');
  for (let round = 1; round <= 3; round++) {
    const { session } = await b.acquire(place, 'shape.go');
    session.open(uri, 'go', readFileSync(join(repo.dir, 'shape.go'), 'utf8'));
    await assert.rejects(ask(session, uri, 6, 5), /exited with code 7/);
    assert.equal(session.running, false);
    // The broker is still here; the first two times it simply starts another.
    if (round < 3) assert.deepEqual(b.status(), []);
  }
  await assert.rejects(b.acquire(place, 'shape.go'), /stopped 3 times in 10 minutes/);
  assert.equal(b.status()[0]!.state, 'failed');
});

test('a killed server leaves the broker working', async () => {
  const { repo, place } = project();
  const b = broker(settings([{ name: 'go' }]));
  const first = (await b.acquire(place, 'shape.go')).session;
  const ended = new Promise<string>((resolve) => { const prior = first.onEnd; first.onEnd = (reason) => { prior?.(reason); resolve(reason); }; });
  process.kill(first.pid!, 'SIGKILL');
  assert.match(await ended, /stopped by SIGKILL/);
  const second = (await b.acquire(place, 'shape.go')).session;
  assert.notEqual(second, first);
  second.open(uriOf(repo.dir, 'shape.go'), 'go', readFileSync(join(repo.dir, 'shape.go'), 'utf8'));
  assert.equal((await ask(second, uriOf(repo.dir, 'shape.go'), 6, 5)).definitions.length, 1);
});

test('while it loads, a server says what it is doing and answers when it is done', async () => {
  const { repo, place } = project();
  const b = broker(settings([{ name: 'go', env: { FAKE_LSP_LOAD_MS: '400' } }]));
  const { session } = await b.acquire(place, 'shape.go');
  session.open(uriOf(repo.dir, 'shape.go'), 'go', readFileSync(join(repo.dir, 'shape.go'), 'utf8'));
  const answer = ask(session, uriOf(repo.dir, 'shape.go'), 6, 5);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(session.busy(), 'Setting up workspace: Loading packages');
  assert.deepEqual(b.status().map((s) => [s.state, s.note]), [['loading', 'Setting up workspace: Loading packages']]);
  assert.equal((await answer).definitions.length, 1);
  assert.equal(session.busy(), undefined);
  assert.equal(b.status()[0]!.state, 'ready');
});

test('servers are kept within the memory budget: the one asked longest ago goes first', async () => {
  const a = project();
  const c = project();
  const sizes = new Map<number, number>();
  const table = async () => [...sizes].map(([pid, rss]) => ({ pid, parent: 1, rss }));
  const b = broker(settings([{ name: 'go' }], { memoryBytes: 1000 }), { table });
  const first = (await b.acquire(a.place, 'shape.go')).session;
  const second = (await b.acquire(c.place, 'shape.go')).session;
  first.lastUsed = Date.now() - 60_000;
  sizes.set(first.pid!, 600).set(second.pid!, 300);
  await b.tick();
  assert.ok(first.running && second.running, 'together within the budget');
  assert.deepEqual(b.status().map((s) => s.memory).sort(), [300, 600]);
  sizes.set(second.pid!, 700);
  await b.tick();
  assert.equal(first.running, false, 'the one asked longest ago is stopped');
  assert.equal(second.running, true);
  // Stopped for room is not a failure: it starts again when asked.
  assert.ok((await b.acquire(a.place, 'shape.go')).session.running);

  // Over the budget on its own: stopping others would not help, so it is stopped and said why.
  sizes.clear();
  sizes.set(second.pid!, 5000);
  await b.tick();
  assert.equal(second.running, false);
  await assert.rejects(b.acquire(c.place, 'shape.go'), /more than the 1 KiB that memory in the \[lsp\] part of .* allows/);
});

test('memory counts a server with everything it started', () => {
  const rows = [
    { pid: 10, parent: 1, rss: 100 }, { pid: 11, parent: 10, rss: 20 }, { pid: 12, parent: 11, rss: 3 },
    { pid: 20, parent: 1, rss: 50 }, { pid: 21, parent: 99, rss: 1000 },
  ];
  assert.deepEqual([...treeMemory(rows, [10, 20, 30])], [[10, 123], [20, 50], [30, 0]]);
});

test('a server nobody asks is stopped, and starts again when asked', async () => {
  const { place } = project();
  // A minute of quiet stops it: long enough that a busy machine never gets there by itself.
  const b = broker(settings([{ name: 'go' }], { idleMs: 60_000 }), { table: async () => [] });
  const first = (await b.acquire(place, 'shape.go')).session;
  await b.tick();
  assert.equal(first.running, true);
  first.lastUsed = Date.now() - 120_000;
  await b.tick();
  assert.equal(first.running, false);
  assert.match(first.ended!, /not being asked anything/);
  assert.deepEqual(b.status(), []);
  assert.notEqual((await b.acquire(place, 'shape.go')).session, first);
});

test('when the files under review move on, the server is told which changed', async () => {
  const { repo, place } = project();
  const log = join(scratch(), 'log');
  const b = broker(settings([{ name: 'go', env: { FAKE_LSP_LOG: log } }]));
  const { session } = await b.acquire(place, 'shape.go');
  const tree = (rev: string) => repo.git('rev-parse', `${rev}^{tree}`);
  await b.sync(session, repo.dir, tree('HEAD'));
  const uri = uriOf(repo.dir, 'shape.go');
  session.open(uri, 'go', readFileSync(join(repo.dir, 'shape.go'), 'utf8'));
  assert.deepEqual((await ask(session, uri, 6, 5)).references.map((r) => r.uri), [uriOf(repo.dir, 'square.go')]);
  // A commit adds a file that uses Measure, deletes nothing, and changes square.go.
  repo.commit('more', { 'circle.go': 'package app\n\nfunc round() int { return Measure(nil) }\n', 'square.go': 'package app\n\nfunc total() int { return 0 }\n' });
  // Not told yet: the server still answers from what it read.
  assert.deepEqual((await ask(session, uri, 6, 5)).references.map((r) => r.uri), [uriOf(repo.dir, 'square.go')]);
  await b.sync(session, repo.dir, tree('HEAD'));
  await b.sync(session, repo.dir, tree('HEAD'));
  const refs = (await ask(session, uri, 6, 5)).references;
  assert.deepEqual(refs.map((r) => r.uri), [uriOf(repo.dir, 'circle.go')]);
  const watched = logged(log).filter((m) => m.method === 'workspace/didChangeWatchedFiles');
  assert.equal(watched.length, 1, 'told once, however many lookups arrive for the same tree');
  assert.deepEqual((watched[0]!.changes as Array<{ uri: string; type: number }>).map((c) => [c.uri.split('/').pop(), c.type]), [['circle.go', 1], ['square.go', 2]]);
});

test('the project folder is the nearest one with a marker, earlier markers first', async () => {
  const dir = scratch();
  for (const d of ['a/b/c', 'web/app/src', 'tools/gen']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ['go.work', 'a/go.mod', 'a/b/go.mod', 'package-lock.json', 'web/package.json', 'web/app/tsconfig.json', 'tools/gen/Thing.csproj']) writeFileSync(join(dir, f), '');
  assert.equal(await projectRoot(dir, join(dir, 'a/b/c'), ['go.mod']), join(dir, 'a/b'), 'the nearest go.mod');
  assert.equal(await projectRoot(dir, join(dir, 'a/b/c'), ['go.work', 'go.mod']), dir, 'a workspace file wins over a nearer module');
  assert.equal(await projectRoot(dir, join(dir, 'web/app/src'), ['pnpm-lock.yaml', 'package-lock.json', 'tsconfig.json', 'package.json']), dir, 'the lockfile marks the workspace of packages');
  assert.equal(await projectRoot(dir, join(dir, 'web/app/src'), ['tsconfig.json', 'package.json']), join(dir, 'web/app'));
  assert.equal(await projectRoot(dir, join(dir, 'tools/gen'), ['*.sln', '*.csproj']), join(dir, 'tools/gen'));
  assert.equal(await projectRoot(dir, join(dir, 'tools'), ['Cargo.toml']), dir, 'no marker: the repository root');
  assert.equal(await projectRoot(join(dir, 'web'), join(dir, 'a/b'), ['go.mod']), join(dir, 'web'), 'never above the repository');
});

test('a program is looked for on the PATH, and never in a folder the PATH names by a relative path', async () => {
  const dir = scratch();
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'srv'), '#!/bin/sh\n');
  writeFileSync(join(bin, 'notes.txt'), 'x');
  chmodSync(join(bin, 'srv'), 0o755);
  assert.equal(await which('srv', `/nonexistent:${bin}`), join(bin, 'srv'));
  assert.equal(await which('notes.txt', bin), undefined, 'not executable');
  assert.equal(await which('srv', '/nonexistent'), undefined);
  // "." or an empty entry on the PATH means the folder a server starts in: the repository's.
  const cwd = process.cwd();
  process.chdir(bin);
  try {
    assert.equal(await which('srv', '.::bin'), undefined);
  } finally {
    process.chdir(cwd);
  }
});

/** Puts a language server among a folder's own installed tools, as a package manager would. */
function installOwn(dir: string, name = 'project-lsp', folder = join('node_modules', '.bin')) {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, name), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}"\n`);
  chmodSync(join(dir, folder, name), 0o755);
  return join(dir, folder, name);
}

test("a repository's own installed tools are run only once the person allows them", async () => {
  const { repo, place } = project();
  const bin = installOwn(repo.dir);
  // Looked for from a folder up to the repository's root, and never above it.
  assert.deepEqual(ownToolFolders(repo.dir, join(repo.dir, 'a', 'b')).map((p) => p.slice(repo.dir.length)), [
    '/a/b/node_modules/.bin', '/a/b/.venv/bin', '/a/b/venv/bin', '/a/node_modules/.bin', '/a/.venv/bin', '/a/venv/bin', '/node_modules/.bin', '/.venv/bin', '/venv/bin',
  ]);
  assert.deepEqual(ownToolFolders(repo.dir, '/somewhere/else').map((p) => p.slice(repo.dir.length)), ['/node_modules/.bin', '/.venv/bin', '/venv/bin']);
  const found = await findCommands([['project-lsp', '--stdio'], ['./node_modules/.bin/project-lsp'], ['/nonexistent/x']], { pathVar: '/usr/bin', projectBins: [join(repo.dir, 'node_modules', '.bin')] });
  assert.deepEqual(found.map((f) => [f.from, f.bin, f.args]), [['project', bin, ['--stdio']]]);

  const row = [{ name: 'go', commands: [['project-lsp']] }];
  let allowed = false;
  const b = broker(settings(row), { env: { PATH: '/usr/bin:/bin' }, allowed: async (asked) => asked.id === 'the-repository' && allowed });
  const here = { ...place, id: 'the-repository' };
  // Not allowed: the server is not started, and the refusal says a click would change that.
  await assert.rejects(b.acquire(here, 'shape.go'), (err: Error) => {
    assert.ok(err instanceof Unavailable);
    assert.equal(err.own, 'project-lsp');
    assert.match(err.message, /project-lsp was not found on the PATH\. This repository has its own project-lsp installed, which is not run until you allow this repository's own tools/);
    return true;
  });
  assert.deepEqual(b.status().map((s) => [s.state, s.own]), [['missing', 'project-lsp']]);
  // Asked again before the answer changes: still refused, still saying what would help.
  await assert.rejects(b.acquire(here, 'shape.go'), (err: Error) => err instanceof Unavailable && err.own === 'project-lsp');

  // The person allows it. The refusal is dropped, so the very next lookup starts the server.
  allowed = true;
  await b.reconsider(repo.dir, true);
  const { session } = await b.acquire(here, 'shape.go');
  assert.equal(session.command.from, 'project');
  assert.equal(session.product, 'fake-lsp 1.0');
  // The refusal is gone from the status: the server is up (still counted as loading in its first seconds).
  assert.deepEqual(b.status().map((s) => [s.state === 'missing', s.own]), [[false, undefined]]);
  // Another repository is not covered by that answer.
  const other = project();
  installOwn(other.repo.dir);
  await assert.rejects(b.acquire({ ...other.place, id: 'another-repository' }, 'shape.go'), (err: Error) => err instanceof Unavailable && err.own === 'project-lsp');

  // The person stops allowing it: the server that came from the repository's tools is stopped.
  allowed = false;
  await b.reconsider(repo.dir, false);
  assert.equal(session.running, false);
  assert.match(session.ended!, /own tools are no longer allowed/);
  await assert.rejects(b.acquire(here, 'shape.go'), (err: Error) => err instanceof Unavailable && err.own === 'project-lsp');
});

test('a folder listed under trust in the settings allows every repository in it', async () => {
  const { repo, place } = project();
  installOwn(repo.dir);
  const row = [{ name: 'go', commands: [['project-lsp']] }];
  // Listed through a folder above the main checkout: a worktree elsewhere counts too.
  const b = broker(settings(row, { trust: [join(repo.dir, '..')] }), { env: { PATH: '/usr/bin:/bin' } });
  const { session } = await b.acquire({ root: repo.dir, homes: ['/somewhere/else', repo.dir] }, 'shape.go');
  assert.equal(session.command.from, 'project');
  const none = broker(settings(row), { env: { PATH: '/usr/bin:/bin' } });
  await assert.rejects(none.acquire(place, 'shape.go'), Unavailable);
});

test('a worktree with nothing installed uses the tools of the main checkout, and a virtual environment counts', async () => {
  const { repo } = project();
  // The main checkout has the server, in a package of a workspace; a new worktree has no node_modules at all.
  repo.commit('a package', { 'web/app/view.go': 'package app\n\nfunc view() int { return Measure(nil) }\n' });
  installOwn(join(repo.dir, 'web'));
  const tree = join(realpathSync(scratch()), 'fresh-worktree');
  repo.git('worktree', 'add', '--quiet', '--detach', tree);
  const row = [{ name: 'go', commands: [['project-lsp']] }];
  const b = broker(settings(row), { env: { PATH: '/usr/bin:/bin' }, allowed: async () => true });
  const { session } = await b.acquire({ root: tree, homes: [tree, repo.dir], id: 'r', main: repo.dir }, 'web/app/view.go');
  assert.equal(session.command.bin, join(repo.dir, 'web', 'node_modules', '.bin', 'project-lsp'), 'found beside the same folder of the main checkout');
  assert.equal(session.folder, tree, 'and it serves the worktree');
  // The worktree's own copy, once it has one, comes first.
  const own = installOwn(join(tree, 'web', 'app'), 'project-lsp', join('.venv', 'bin'));
  await b.reconsider(tree, false);
  assert.equal(session.running, false);
  assert.equal((await b.acquire({ root: tree, homes: [tree, repo.dir], id: 'r', main: repo.dir }, 'web/app/view.go')).session.command.bin, own);
});

test('answers about repositories are kept in a file, and one answer covers a repository', async () => {
  const file = join(scratch(), 'state', 'trusted.json');
  const store = new TrustStore(file);
  assert.equal(await store.has('/code/gram/.git'), false);
  assert.deepEqual(await store.list(), []);
  await Promise.all([store.allow('/code/gram/.git', '/code/gram'), store.allow('/code/other/.git', '/code/other')]);
  assert.equal(await store.has('/code/gram/.git'), true);
  // Another process reads the same answers: the command line and a host share them.
  const second = new TrustStore(file);
  assert.deepEqual((await second.list()).map((r) => [r.id, r.root]), [['/code/gram/.git', '/code/gram'], ['/code/other/.git', '/code/other']]);
  const first = (await second.list())[0]!.at;
  await second.allow('/code/gram/.git', '/code/gram');
  assert.equal((await second.list())[0]!.at, first, 'allowing again changes nothing');
  await second.revoke('/code/gram/.git');
  assert.equal(await store.has('/code/gram/.git'), false, 'the first sees what the second changed');
  assert.equal(await store.has('/code/other/.git'), true);
  // A file that cannot be read allows nothing, and the next answer replaces it.
  writeFileSync(file, '{ not json');
  assert.equal(await store.has('/code/other/.git'), false);
  await store.allow('/code/x/.git', '/code/x');
  assert.deepEqual((await new TrustStore(file).list()).map((r) => r.id), ['/code/x/.git']);
});

test("a project's environment comes from mise when mise gives it, and from this process when it does not", async () => {
  const dir = scratch();
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const fake = (body: string) => { writeFileSync(join(bin, 'mise'), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, 'mise'), 0o755); };
  const base = { PATH: `${bin}:/usr/bin:/bin`, KEEP: 'yes', GOFLAGS: 'old' };
  fake(`[ "$1 $2" = "env --json" ] || exit 2\nprintf '{"PATH":"/tools/go/1.27.4/bin:%s","GOFLAGS":"-mod=mod","N":5}' "$PATH"`);
  const given = await projectEnvironment(dir, 'auto', base);
  assert.equal(given.via, 'mise');
  assert.equal(given.env.PATH, `/tools/go/1.27.4/bin:${base.PATH}`);
  assert.equal(given.env.GOFLAGS, '-mod=mod');
  assert.equal(given.env.KEEP, 'yes');
  assert.equal(given.env.N, undefined, 'only text values are variables');
  assert.equal(given.note, undefined);

  fake(`printf 'mise \\033[31mERROR\\033[0m Config files in ~/x/mise.toml are not trusted.\\n' >&2; exit 1`);
  const refused = await projectEnvironment(dir, 'auto', base);
  assert.equal(refused.via, undefined);
  assert.equal(refused.env.GOFLAGS, 'old');
  assert.match(refused.note!, /mise did not give this project's environment.*mise ERROR Config files in ~\/x\/mise.toml are not trusted\./);

  assert.deepEqual(await projectEnvironment(dir, 'none', base), { env: base });
  assert.deepEqual(await projectEnvironment(dir, 'auto', { PATH: '/usr/bin' }), { env: { PATH: '/usr/bin' } });
  assert.match((await projectEnvironment(dir, 'mise', { PATH: '/usr/bin' })).note!, /mise is not on the PATH/);
});

test('answers come in several shapes and are flattened to places', () => {
  const range = { start: { line: 4, character: 2 }, end: { line: 4, character: 9 } };
  assert.deepEqual(places({ uri: 'file:///a.go', range }), [{ uri: 'file:///a.go', line: 4, character: 2 }]);
  assert.deepEqual(places([{ uri: 'file:///a.go', range }, { uri: 'file:///a.go', range }]), [{ uri: 'file:///a.go', line: 4, character: 2 }], 'the same line twice is one place');
  assert.deepEqual(places([{ targetUri: 'file:///b.ts', targetRange: { start: { line: 1, character: 0 } }, targetSelectionRange: { start: { line: 2, character: 7 } } }]), [{ uri: 'file:///b.ts', line: 2, character: 7 }]);
  assert.deepEqual(places(null), []);
  assert.deepEqual(places([null, {}, { uri: 5 }]), []);
});

test('hover text is split into the declaration and its documentation', () => {
  const gopls = { contents: { kind: 'markdown', value: '```go\nfunc bufio.NewScanner(r io.Reader) *bufio.Scanner\n```\n\n---\n\nNewScanner returns a new \\[Scanner] to read from r. The split function defaults to \\[ScanLines].\n\n\n---\n\n[`bufio.NewScanner` on pkg.go.dev](https://pkg.go.dev/bufio#NewScanner)' } };
  assert.deepEqual(hoverOf(gopls), {
    signature: 'func bufio.NewScanner(r io.Reader) *bufio.Scanner',
    doc: 'NewScanner returns a new [Scanner] to read from r. The split function defaults to [ScanLines].',
    link: 'https://pkg.go.dev/bufio#NewScanner',
  });
  assert.deepEqual(hoverOf({ contents: [{ language: 'typescript', value: 'const x: number' }, 'The count.'] }), { signature: 'const x: number', doc: 'The count.' });
  assert.deepEqual(hoverOf({ contents: 'plain words' }), { doc: 'plain words' });
  assert.equal(hoverOf(null), undefined);
  assert.equal(hoverOf({ contents: '' }), undefined);
});

test('a place outside the repository is named by what it is part of', () => {
  const home = '/home/ada';
  const at = (path: string, name = 'X') => outsidePlace(pathToFileURL(path).href, name, home);
  assert.deepEqual(at('/home/ada/.local/share/mise/installs/go/1.27.4/src/bufio/scan.go', 'NewScanner'), { module: 'bufio', kind: 'std', label: 'bufio/scan.go', docs: 'https://pkg.go.dev/bufio#NewScanner' });
  assert.deepEqual(at('/usr/local/go/src/net/http/server.go', 'Handler'), { module: 'net/http', kind: 'std', label: 'net/http/server.go', docs: 'https://pkg.go.dev/net/http#Handler' });
  assert.deepEqual(at('/home/ada/go/pkg/mod/github.com/jackc/pgx/v5@v5.7.2/pgxpool/pool.go', 'Pool'), { module: 'github.com/jackc/pgx/v5/pgxpool', kind: 'dependency', label: 'github.com/jackc/pgx/v5/pgxpool/pool.go', docs: 'https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool#Pool' });
  assert.equal(at('/home/ada/go/pkg/mod/github.com/!burnt!sushi/toml@v1.4.0/decode.go').module, 'github.com/BurntSushi/toml');
  assert.deepEqual(at('/home/ada/go/pkg/mod/golang.org/toolchain@v0.0.1-go1.27.4.linux-arm64/src/strings/builder.go', 'Builder'), { module: 'strings', kind: 'std', label: 'strings/builder.go', docs: 'https://pkg.go.dev/strings#Builder' });
  // An old GOPATH checkout is somebody's code, not the standard library.
  assert.equal(at('/home/ada/go/src/github.com/me/tool/x.go').kind, 'dependency');
  assert.deepEqual(at('/repo/node_modules/.pnpm/react@19.1.0/node_modules/react/index.d.ts'), { module: 'react', kind: 'dependency', label: 'react/index.d.ts', docs: 'https://www.npmjs.com/package/react' });
  assert.equal(at('/repo/node_modules/@tanstack/react-query/build/index.d.ts').module, '@tanstack/react-query');
  assert.equal(at('/repo/node_modules/@types/node/fs.d.ts').module, 'node');
  assert.deepEqual(at('/repo/node_modules/typescript/lib/lib.es5.d.ts'), { module: "TypeScript's built-in library", kind: 'std', label: 'lib.es5.d.ts' });
  assert.deepEqual(outsidePlace('bundled:///libs/lib.es2015.promise.d.ts', 'Promise', home), { module: "TypeScript's built-in library", kind: 'std', label: 'lib.es2015.promise.d.ts' });
  assert.deepEqual(at('/home/ada/.cargo/registry/src/index.crates.io-6f17d22bba15001f/serde-1.0.219/src/de/mod.rs'), { module: 'serde', kind: 'dependency', label: 'serde/src/de/mod.rs', docs: 'https://docs.rs/serde/1.0.219' });
  assert.deepEqual(at('/home/ada/other/project/lib.zig'), { module: '~/other/project', kind: 'dependency', label: '~/other/project/lib.zig' });
});

test("a server has a group of its own, or its host's; there only the process started here is signalled, and the rest hears its input end", async () => {
  const { place } = project();
  const dir = scratch();
  const launcher = join(dir, 'launch.sh');
  // The server is the launcher's child, and holds the input the launcher was given.
  writeFileSync(launcher, `#!/bin/sh\nexec 3<&0\n"${process.execPath}" "${FAKE}" <&3 &\necho $! > "${dir}/child"\nwait\n`);
  chmodSync(launcher, 0o755);
  const row = (what: string, pid: number) => {
    try {
      return execFileSync('ps', ['-o', `${what}=`, '-p', String(pid)], { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  for (const inheritGroup of [false, true]) {
    const b = broker(settings([{ name: 'go', commands: [[launcher]] }]), inheritGroup ? { inheritGroup } : {});
    const { session } = await b.acquire(place, 'square.go');
    const child = Number(readFileSync(join(dir, 'child'), 'utf8'));
    const group = inheritGroup ? row('pgid', process.pid) : String(session.pid);
    assert.deepEqual([row('pgid', session.pid!), row('pgid', child)], [group, group]);
    await b.dispose();
    const gone = () => ['', 'Z'].includes(row('stat', child).slice(0, 1));
    for (const end = Date.now() + 2000; !gone() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
    assert.ok(gone(), 'what the launcher started has gone too');
  }
});

test('shutting down stops a server that is still starting, without waiting for it to answer', async () => {
  const { place } = project();
  const log = join(scratch(), 'log');
  const b = broker(settings([{ name: 'go', env: { FAKE_LSP_MODE: 'never-ready', FAKE_LSP_LOG: log } }]));
  const refused = assert.rejects(b.acquire(place, 'square.go'), Unavailable);
  for (const end = Date.now() + 5000; !existsSync(log) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
  const from = Date.now();
  await b.dispose();
  assert.ok(Date.now() - from < 4000, 'not the 30 seconds it had to answer');
  await refused;
  assert.deepEqual(b.status().filter((s) => s.state === 'starting'), []);
});
