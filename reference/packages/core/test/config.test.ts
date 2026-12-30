import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'smol-toml';
import { BUILT_IN_SERVERS, defaultMemoryBytes, isTrusted, languageFor, loadSettings, parseBytes, parseDuration, serverFor, settingsFrom } from '../src/config/config.ts';
import { configDir, configFile } from '../src/config/paths.ts';
import { unsupported } from '../src/platform.ts';

const read = (toml: string) => settingsFrom(parse(toml), '/x/config.toml');

test('settings live in the XDG folder when it is set, else in ~/.config, on macOS too', () => {
  const home = '/home/ada';
  assert.equal(configFile({ env: { XDG_CONFIG_HOME: '/cfg' }, home }), '/cfg/raven/config.toml');
  assert.equal(configFile({ env: {}, home }), '/home/ada/.config/raven/config.toml');
  // One rule for every system raven runs on: a home on macOS gets ~/.config too, not ~/Library.
  assert.equal(configFile({ env: {}, home: '/Users/ada' }), '/Users/ada/.config/raven/config.toml');
  assert.equal(configDir({ env: {}, home: '/Users/ada' }), '/Users/ada/.config/raven');
  // XDG_CONFIG_HOME wins: it is the person saying where settings go.
  assert.equal(configFile({ env: { XDG_CONFIG_HOME: '/Users/ada/settings' }, home: '/Users/ada' }), '/Users/ada/settings/raven/config.toml');
  // A relative XDG_CONFIG_HOME is invalid by the specification and is passed over.
  assert.equal(configFile({ env: { XDG_CONFIG_HOME: 'cfg' }, home }), '/home/ada/.config/raven/config.toml');
  assert.equal(configFile({ env: { RAVEN_CONFIG: '/tmp/try.toml', XDG_CONFIG_HOME: '/cfg' }, home }), '/tmp/try.toml');
});

test('raven says in one sentence that it does not run on Windows, and nothing of the kind elsewhere', () => {
  assert.equal(unsupported('win32'), 'raven does not run on Windows. It is built for Linux and macOS.');
  assert.deepEqual([unsupported('linux'), unsupported('darwin'), unsupported('freebsd'), unsupported()], [undefined, undefined, undefined, undefined]);
});

test('with no file, the built-in servers are in use', async () => {
  const s = await loadSettings({ file: join(mkdtempSync(join(tmpdir(), 'raven-config-')), 'config.toml'), env: {} });
  assert.equal(s.exists, false);
  assert.deepEqual(s.problems, []);
  assert.equal(s.lsp.enabled, true);
  assert.deepEqual(s.lsp.servers.map((x) => x.name), ['go', 'typescript', 'rust', 'python']);
  assert.deepEqual(serverFor(s, 'tsx')?.commands[0], ['tsc', '--lsp', '--stdio']);
  assert.equal(serverFor(s, 'cobol'), undefined);
  assert.ok(s.lsp.memoryBytes > 0 && s.lsp.memoryBytes <= 16 * 1024 ** 3);
  assert.equal(defaultMemoryBytes(64 * 1024 ** 3), 16 * 1024 ** 3);
  assert.equal(defaultMemoryBytes(16 * 1024 ** 3), 8 * 1024 ** 3, 'half of a small machine');
});

test('a row changes the built-in server of the same name and adds new ones', () => {
  const s = read(`
[languages]
zig = [".zig", ".ZON", "build.zig.zon"]

[lsp]
memory = "4GiB"
idle = "1h30m"
environment = "none"
trust = ["~/work", "/srv/code/"]

[lsp.servers.go]
command = ["/opt/gopls/bin/gopls", "-remote=auto"]
env = { GOFLAGS = "-tags=integration" }
options = { staticcheck = true }

[lsp.servers.zig]
languages = ["zig"]
roots = ["build.zig"]
commands = [["zls"], ["~/bin/zls", "--stdio"]]

[lsp.servers.python]
enabled = false
`);
  assert.deepEqual(s.problems, []);
  assert.equal(s.lsp.memoryBytes, 4 * 1024 ** 3);
  assert.equal(s.lsp.idleMs, 90 * 60_000);
  assert.equal(s.lsp.environment, 'none');
  assert.equal(s.lsp.trust.length, 2);
  assert.ok(s.lsp.trust[0]!.endsWith('/work') && !s.lsp.trust[0]!.startsWith('~'));
  assert.equal(s.lsp.trust[1], '/srv/code');
  // The person's rows come first, then the built-in rows they did not name; python is turned off.
  assert.deepEqual(s.lsp.servers.map((x) => x.name), ['go', 'zig', 'typescript', 'rust']);
  const go = serverFor(s, 'go')!;
  assert.deepEqual(go.commands, [['/opt/gopls/bin/gopls', '-remote=auto']]);
  assert.deepEqual(go.roots, ['go.work', 'go.mod'], 'what the row leaves out stays built-in');
  assert.deepEqual(go.env, { GOFLAGS: '-tags=integration' });
  assert.deepEqual(go.options, { staticcheck: true });
  assert.equal(go.source, 'built-in, changed in settings');
  const zig = serverFor(s, 'zig')!;
  assert.equal(zig.commands.length, 2);
  assert.ok(zig.commands[1]![0]!.endsWith('/bin/zls') && !zig.commands[1]![0]!.startsWith('~'));
  assert.equal(languageFor(s, 'src/main.zig'), 'zig');
  assert.equal(languageFor(s, 'deps.zon'), 'zig');
  assert.equal(languageFor(s, 'build.zig.zon'), 'zig');
  assert.equal(languageFor(s, 'a/b.go'), 'go');
  assert.equal(languageFor(s, 'README'), undefined);
  // The built-in table is untouched by a merge.
  assert.deepEqual(BUILT_IN_SERVERS.find((x) => x.name === 'go')!.commands, [['gopls']]);
});

test('mistakes are reported and leave the built-in value in place', () => {
  const s = read(`
colour = "blue"

[lsp]
enabled = "yes"
memory = "lots"
idle = "soon"
environment = "nix"
trust = ["relative/path"]
prewarm = true

[lsp.servers.go]
command = "gopls serve"
root = ["go.mod"]

[lsp.servers.ts]
languages = ["typescript"]
command = ["./node_modules/.bin/tsc", "--lsp"]

[lsp.servers.zig]
command = ["zls"]
`);
  const has = (part: string) => assert.ok(s.problems.some((p) => p.includes(part)), `expected a problem mentioning ${part} in:\n${s.problems.join('\n')}`);
  has('colour is not a setting');
  has('lsp.enabled must be true or false');
  has('lsp.memory must be a size');
  has('lsp.idle must be a time');
  has('lsp.environment must be');
  has('lsp.trust has "relative/path"');
  has('lsp.prewarm is not a setting');
  has('lsp.servers.go.command must be a program and its arguments as a list');
  has('lsp.servers.go.root is not a setting');
  // A command relative to a folder could be supplied by the repository a server starts in.
  has('lsp.servers.ts.command cannot be used');
  has('lsp.servers.zig serves no language');
  assert.equal(s.lsp.enabled, true);
  assert.deepEqual(serverFor(s, 'go')!.commands, [['gopls']], 'the broken command is not used');
  // The broken typescript row is dropped; the built-in one still serves the language.
  assert.deepEqual(serverFor(s, 'typescript')!.name, 'typescript');
});

test('a file that is not TOML reports where, and built-in settings are used', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'raven-config-')), 'config.toml');
  writeFileSync(file, '[lsp\nenabled = true\n');
  const s = await loadSettings({ file, env: {} });
  assert.equal(s.exists, true);
  assert.equal(s.problems.length, 1);
  assert.match(s.problems[0]!, /could not be read.*line 1/);
  assert.equal(s.lsp.servers.length, 4);
});

test('RAVEN_LSP=off turns servers off for one run', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'raven-config-')), 'config.toml');
  writeFileSync(file, '[lsp]\nenabled = true\n');
  assert.equal((await loadSettings({ file, env: {} })).lsp.enabled, true);
  assert.equal((await loadSettings({ file, env: { RAVEN_LSP: 'off' } })).lsp.enabled, false);
});

test('the web settings say whether review pages are published over the tailnet', () => {
  assert.deepEqual(read('').web, { tailscale: false, port: 7283, idleMs: 30 * 60_000 });
  const set = read('[web]\nport = 9000\nidle = "2h"\n');
  assert.deepEqual([set.web.port, set.web.idleMs, set.problems], [9000, 7_200_000, []]);
  const off = read('[web]\nport = 80\nidle = 0\n');
  assert.deepEqual([off.web.port, off.web.idleMs], [7283, 30 * 60_000]);
  assert.ok(off.problems.some((p) => p.includes('web.port must be a port number')) && off.problems.some((p) => p.includes('web.idle must be a time')));
  const on = read('[web]\ntailscale = true\n');
  assert.deepEqual([on.web.tailscale, on.problems], [true, []]);
  const wrong = read('[web]\ntailscale = "yes"\ncolour = 80\n');
  assert.equal(wrong.web.tailscale, false);
  assert.ok(wrong.problems.some((p) => p.includes('web.tailscale must be true or false')));
  assert.ok(wrong.problems.some((p) => p.includes('web.colour is not a setting')));
});

test('sizes and times read the way people write them', () => {
  assert.equal(parseBytes('12GiB'), 12 * 1024 ** 3);
  assert.equal(parseBytes('512 MiB'), 512 * 1024 ** 2);
  assert.equal(parseBytes('8GB'), 8e9);
  assert.equal(parseBytes('2g'), 2 * 1024 ** 3);
  assert.equal(parseBytes(0), 0);
  assert.equal(parseBytes('12 parsecs'), undefined);
  assert.equal(parseDuration('15m'), 900_000);
  assert.equal(parseDuration('1h30m'), 5_400_000);
  assert.equal(parseDuration(90), 90_000);
  assert.equal(parseDuration('soon'), undefined);
});

test('a repository is trusted when it, or a folder above it, is listed', () => {
  const s = read('[lsp]\ntrust = ["/home/ada/work", "/srv/one"]\n');
  assert.equal(isTrusted(s, ['/home/ada/work/api']), true);
  assert.equal(isTrusted(s, ['/home/ada/work']), true);
  assert.equal(isTrusted(s, ['/home/ada/workshop']), false, 'a folder whose name only starts the same is not under it');
  // A worktree elsewhere is trusted through the main checkout it belongs to.
  assert.equal(isTrusted(s, ['/tmp/worktrees/x', '/srv/one']), true);
  assert.equal(isTrusted(s, ['/tmp/worktrees/x']), false);
  assert.equal(isTrusted(read(''), ['/home/ada/work/api']), false);
});

test('the view a review opens in is Focus, unless the settings name another; a wrong one is reported', () => {
  assert.equal(read('').review.view, 'focus');
  assert.equal(read('[review]\nview = "diff"').review.view, 'diff');
  assert.equal(read('[review]\nview = "file"').review.view, 'file');
  const wrong = read('[review]\nview = "split"\nfold = true');
  assert.equal(wrong.review.view, 'focus');
  assert.deepEqual(wrong.problems, ['review.fold is not a setting this version knows (review has "view")', 'review.view must be "focus", "diff" or "file"']);
});
