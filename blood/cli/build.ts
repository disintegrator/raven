// Builds `raven` as one file with everything in it: the review page, the agents' skill and the version.
//   bun blood/cli/build.ts [-o FILE] [--version X] [--page FILE] [--skill FILE] [--target TRIPLE] [--dev]
// The page is built first (bun blood/web/build.ts). The program is built in a copy of the workspace, in
// out/stage, where app/page_text.blood has the text; the checkout stays as it is.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const here = import.meta.dir;
const root = join(here, '..');
const { values: args } = parseArgs({
  options: {
    out: { type: 'string', short: 'o', default: join(root, 'out/raven') },
    version: { type: 'string', default: 'dev' },
    page: { type: 'string', default: join(root, 'web/dist/page.html') },
    skill: { type: 'string', default: join(root, '../skills/raven/SKILL.md') },
    target: { type: 'string' },
    dev: { type: 'boolean', default: false },
  },
});
function stop(why: string): never {
  console.error(`raven build: ${why}`);
  process.exit(1);
}
if (!/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/.test(args.version)) stop(`${args.version} is not a version`);
for (const [file, how] of [[args.page, 'bun blood/web/build.ts builds it'], [args.skill, 'name it with --skill']] as const) if (!existsSync(file)) stop(`no ${file}: ${how}`);

/** A Blood string literal that reads back as `text`. */
function literal(text: string): string {
  return `"${text.replace(/[\\"$\u0000-\u001f\u007f\u2028\u2029\ufeff]/g, (c) => ({ '\\': '\\\\', '"': '\\"', $: '$$', '\n': '\\n', '\r': '\\r', '\t': '\\t' })[c] ?? `\\u{${c.charCodeAt(0).toString(16)}}`)}"`;
}
function read(file: string): string {
  const bytes = readFileSync(file);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) stop(`${file} is not UTF-8`);
  return text;
}

const stage = join(root, 'out/stage');
const kept = new Set<string>();
/** Writes only what changed, so that Blood builds only that again. */
function put(path: string, content: string | Buffer) {
  kept.add(path);
  if (existsSync(path) && readFileSync(path).equals(Buffer.from(content))) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const workspace = read(join(root, 'workspace.blood'));
const members = [...(/members:\s*\[([^\]]*)\]/.exec(workspace)?.[1] ?? '').matchAll(/"([\w/]+)"/g)].map((m) => m[1]!);
if (!members.includes('app')) stop('workspace.blood does not list app');
for (const file of ['workspace.blood', 'package.lock']) put(join(stage, file), readFileSync(join(root, file)));
for (const member of members) for (const file of files(join(root, member))) if (file.endsWith('.blood') && lstatSync(file).isFile()) put(join(stage, relative(root, file)), readFileSync(file));
put(join(stage, 'app/page_text.blood'), `namespace raven

// Written by cli/build.ts.
pub fn built_version() -> str { ${literal(args.version)} }

pub fn built_page() -> str { ${literal(read(args.page))} }

pub fn built_skill() -> str { ${literal(read(args.skill))} }
`);
for (const member of members) for (const file of files(join(stage, member))) if (!kept.has(file)) rmSync(file);

const out = resolve(args.out);
mkdirSync(dirname(out), { recursive: true });
// Beside the old one and then in its place: a raven that runs keeps the file it started from.
const fresh = `${out}.${process.pid}.new`;
try {
  execFileSync(process.env.BLOOD ?? 'blood', ['--db', 'db', 'build', 'raven.main', '-o', fresh, ...(args.target ? ['--target', args.target] : []), ...(args.dev ? ['--dev'] : [])], { cwd: stage, stdio: 'inherit', env: { ...process.env, BLOOD_DB: '' }, timeout: 900_000 });
  chmodSync(fresh, 0o755);
  renameSync(fresh, out);
} catch {
  rmSync(fresh, { force: true });
  stop('blood build failed');
}
console.log(`${out}: raven ${args.version}, ${(readFileSync(out).length / 1e6).toFixed(1)} MB`);
