// Builds the review page into one HTML file, `dist/page.html`, and Blood's own preview host along with it.
//   BLOOD_SRC=<a checkout of Blood v0.0.28> bun blood/web/build.ts [--check]
// The page's packages are staged in dist/stage with copies of the contract and of Blood's UI, so neither
// this checkout's workspace nor Blood's changes. --check also runs the types, the tests and the linter.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const VERSION = '0.0.28';
const here = import.meta.dir;
/** Elsewhere, for somebody who builds it beside others. */
const dist = resolve(process.env.RAVEN_WEB_DIST ?? join(here, 'dist'));
const stage = join(dist, 'stage');
const src = process.env.BLOOD_SRC ?? '';
const blood = process.env.BLOOD ?? 'blood';

function stop(why: string): never {
  console.error(`raven web: ${why}`);
  process.exit(1);
}
if (!existsSync(join(src, 'pkg/ui/web/js/host.js'))) stop(`set BLOOD_SRC to a checkout of github.com/anomalyco/blood at v${VERSION}`);
if (!execFileSync(blood, ['--version']).toString().trim().split(/\s+/).includes(VERSION)) stop(`needs Blood ${VERSION}`);

const kept = new Set<string>();
/** Writes only what changed, so that Blood checks and builds only that again. */
function put(path: string, content: string | Buffer) {
  kept.add(path);
  if (existsSync(path) && readFileSync(path).equals(Buffer.from(content))) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}
function copy(from: string, to: string, wanted: (file: string) => boolean = () => true) {
  for (const file of files(from)) if (wanted(file)) put(join(to, relative(from, file)), readFileSync(file));
}
/** Changes a copy of Blood's own file, and stops when it isn't the file this was written for. */
function adapt(source: string, file: string, changes: [from: string, to: string][]) {
  for (const [from, to] of changes) {
    if (!source.includes(from)) stop(`${file} isn't Blood ${VERSION}'s: no ${JSON.stringify(from)}`);
    source = source.replaceAll(from, () => to);
  }
  return source;
}
const upstream = (file: string) => readFileSync(join(src, file), 'utf8');

const libs = ['std', 'pkg/verify', 'pkg/abi', 'pkg/color', 'pkg/gpu', 'pkg/motion', 'pkg/ui'];
for (const lib of libs) copy(join(src, lib), join(stage, lib), (f) => !f.includes('/web/js/') && !f.endsWith('/web/surface.blood'));
put(join(stage, 'workspace.blood'), `Workspace { members: [${[...libs, ...['tokens', 'authority', 'doc', 'handoff', 'render_plan', 'web'].map((p) => `pkg/ui/${p}`), 'pkg/contract', 'pkg/raven'].map((m) => JSON.stringify(m)).join(', ')}] }\n`);
put(join(stage, 'pkg/ui/web/measured.blood'), readFileSync(join(here, 'browser/measured.blood')));
put(join(stage, 'pkg/ui/web/surface.blood'), adapt(upstream('pkg/ui/web/surface.blood'), 'surface.blood', [
  ['    last_was_pointer: bool = false\n', '    last_was_pointer: bool = false\n    pub text: Measured = Measured {}\n'],
  ['ui.OutlineText {}', 's.text'],
]));
copy(join(here, '../contract'), join(stage, 'pkg/contract'));
copy(join(here, 'app'), join(stage, 'pkg/raven'));
put(join(stage, 'pkg/raven/frame.blood'), adapt(upstream('tools/ui-preview/frame.blood'), 'frame.blood', [['namespace preview', 'namespace raven.web']]));
for (const dir of ['std', 'pkg']) for (const file of files(join(stage, dir))) if (!kept.has(file)) rmSync(file);

function run(...args: string[]) {
  try {
    execFileSync(blood, ['--db', 'db', ...args], { cwd: stage, stdio: 'inherit', env: { ...process.env, BLOOD_STD_STORE: '0' }, timeout: 600_000 });
  } catch {
    stop(`blood ${args[0]} failed`);
  }
}
if (process.argv.includes('--check')) {
  run('check', 'pkg/raven');
  run('test', 'pkg/raven');
  run('lint', ...files(join(here, 'app')).map((f) => join('pkg/raven', relative(join(here, 'app'), f))));
}
run('build', 'raven.web', '--cdylib', '--target', 'wasm32-unknown-unknown', '-o', 'page.wasm');

// Blood's browser host, with what the page adds: calls of its own, a pane in the frame, nothing fetched.
const js = join(dist, 'js');
cpSync(join(src, 'pkg/ui/web/js'), js, { recursive: true, filter: (f) => statSync(f).isDirectory() || /\/(abi|editor|host|render|trap|window)\.js$/.test(f) });
put(join(js, 'render.js'), adapt(upstream('pkg/ui/web/js/render.js'), 'render.js', [
  [`await (await load(new URL('ui.wgsl', import.meta.url))).text()`, JSON.stringify(upstream('pkg/ui/linux/shaders.wgsl.inc'))],
  // The fonts are the page's, and may be those of the program around it.
  ['const FACES = {', 'export const FONTS = { ui: \'system-ui,sans-serif\', mono: \'ui-monospace,SFMono-Regular,Menlo,monospace\' }\nconst FACES = {'],
  [`.replace('{s}', String(size))`, `.replace('{s}', String(size)).replace('ui-monospace,SFMono-Regular,Menlo,monospace', () => FONTS.mono).replace('system-ui,sans-serif', () => FONTS.ui)`],
]));
put(join(js, 'window.js'), adapt(upstream('pkg/ui/web/js/window.js'), 'window.js', [
  ['    get dead() { return dead },\n', `    get dead() { return dead },
    /** Calls an export of the page's with the surface, and text when there is some. */
    call(name, text, ...rest) {
      if (text === undefined) return callExport(() => e[name](handle, ...rest))
      const data = encoder.encode(text)
      const ptr = alloc(Math.max(data.length, 1))
      new Uint8Array(e.memory.buffer, ptr, data.length).set(data)
      try { return callExport(() => e[name](handle, ptr, data.length)) } finally { if (!dead) e.blood_free(ptr, Math.max(data.length, 1)) }
    },
    /** What raven_take readied, or nothing. */
    take(what) {
      const n = callExport(() => e.raven_take(handle, what)) >>> 0
      if (!n) return ''
      const ptr = alloc(n)
      const got = callExport(() => e.raven_copy(handle, ptr, n)) >>> 0
      const text = decoder.decode(new Uint8Array(e.memory.buffer, ptr, got))
      e.blood_free(ptr, n)
      return text
    },
`],
]));
put(join(js, 'host.js'), adapt(upstream('pkg/ui/web/js/host.js'), 'host.js', [
  [`load('surface.wasm').then(r => r.arrayBuffer())`, 'Promise.resolve(opts.wasm)'],
  [`matchMedia('(prefers-reduced-motion: reduce)').matches)\n`, `matchMedia('(prefers-reduced-motion: reduce)').matches)\n    opts.opened(ui, () => send())\n`],
  [`      sync(frame, type === ev.down)\n`, `      sync(frame, type === ev.down)\n      opts.framed(frame)\n`],
  // The page starts it, once it has somebody to talk to.
  [`if (typeof document !== 'undefined' && document.getElementById('surface')) {\n  start().catch(fail)\n}`, ''],
]));
const built = await Bun.build({ entrypoints: [join(here, 'browser/page.js')], target: 'browser', format: 'iife', minify: true, plugins: [{ name: 'built', setup(b) { b.onResolve({ filter: /^built:/ }, (a) => ({ path: join(dist, a.path.slice(6)) })); } }] });
if (!built.success) stop(built.logs.join('\n'));
const script = (await built.outputs[0]!.text()).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--');
const wasm = readFileSync(join(stage, 'page.wasm'));
// The file has no server to say this when somebody opens it from a disk: it may run its own script and
// nothing else, and reach nothing. A program that frames it says as much again, and may say more.
const policy = `default-src 'none'; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;
// The page carries Blood's code, compiled and as it is, and what that was made from: their licences go along,
// in every copy somebody saves of it. They stand past the first kilobyte, where a browser looks for the charset.
const notices = ['LICENSE', 'THIRD-PARTY-NOTICES.md', 'UNICODE-LICENSE.txt'].map((file) => upstream(file).trim());
if (!notices[0]!.startsWith('MIT License') || !notices[0]!.includes('Copyright') || !notices[1]!.includes('Third-Party') || !/UNICODE LICENSE V3/i.test(notices[2]!)) stop('the licences in BLOOD_SRC are not the ones expected');
const licence = notices.join('\n\n----\n\n');
if (/<!--|--!?>/.test(licence)) stop('a licence in BLOOD_SRC would end the comment it stands in');
const html = readFileSync(join(here, 'browser/page.html'), 'utf8')
  .replace('/*licence*/', () => `Parts of this page are Blood (github.com/anomalyco/blood, v${VERSION}):\n\n${licence}`)
  .replace('/*policy*/', () => policy)
  .replace('/*css*/', () => readFileSync(join(here, 'browser/page.css'), 'utf8'))
  .replace('/*wasm*/', () => wasm.toString('base64'))
  .replace('/*js*/', () => script);
writeFileSync(join(dist, 'page.html'), html);
console.log(`${join(dist, 'page.html')}: ${(html.length / 1e6).toFixed(2)} MB, of it ${(wasm.length / 1e6).toFixed(2)} MB Wasm`);
