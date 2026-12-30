// The scripts that run in a browser: the review app's page (web/main.ts) and the app inside a shared
// file (web/viewer.ts). A release binary carries them built. From source they are built with Vite
// (packages/ui/build.ts) on first use, and kept on disk, in node_modules/.cache/raven of the
// checkout: a build takes seconds, and every process run from source would pay it again.
//
// A script kept there is used while every file it was built from reads as it did, and so do the
// files that say how it is built (the build itself, the lockfile, the routes there are). Any edit to
// the app's source builds it again.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import embedded from './web/embedded.ts';

export type BrowserEntry = 'main' | 'viewer';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const source = (name: string) => fileURLToPath(new URL(`./web/${name}`, import.meta.url));

/** A browser script as built, and every file it was built from. */
export interface BrowserBuild {
  text: string;
  /** The paths of the files in the script, absolute. Release notices are made from them. */
  files: string[];
}

/** Builds one browser script: one file, no imports left, minified, with the app's stylesheet in it. */
export async function buildBrowser(entry: BrowserEntry): Promise<BrowserBuild> {
  // Put together here so that no bundler follows it, which a plain name would not stop one doing:
  // what builds the app (Vite) is no part of a release.
  const builder = ['@raven/ui', 'build'].join('/');
  const { buildApp } = (await import(builder)) as typeof import('@raven/ui/build');
  const built = await buildApp({ entry: source(`${entry}.ts`) });
  // A module id is a path, with a query when a plugin made something of the file; or a virtual
  // module's name, which starts with a NUL and is no file.
  const files = built.modules.filter((m) => !m.id.startsWith('\0')).map((m) => m.id.replace(/\?.*$/, ''));
  return { text: built.text, files: [...new Set(files)] };
}

/** Where scripts built from source are kept, and how they are built: a test gives its own. */
export interface BuildCache {
  dir: string;
  build(entry: BrowserEntry): Promise<BrowserBuild>;
  /** What says how a script is built, besides the files it holds. */
  settings(entry: BrowserEntry): string;
}

interface Kept {
  settings: string;
  /** Each file the script was built from, with the digest of what it held. */
  files: Record<string, string | null>;
  text: string;
}

const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const digestOf = (path: string): string | null => {
  try {
    return digest(readFileSync(path));
  } catch {
    return null;
  }
};

/** The build, the lockfile (which holds the versions of Vite and its plugins), the routes there are, and the runtime. */
function buildSettings(entry: BrowserEntry): string {
  const ui = join(ROOT, 'packages/ui');
  return JSON.stringify({
    entry,
    runtime: process.env.RAVEN_RUNTIME === 'react' ? 'react' : 'redact',
    build: digestOf(join(ui, 'build.ts')),
    base: digestOf(join(ui, 'src/app/styles/base.css')),
    lock: digestOf(join(ROOT, 'bun.lock')),
    routes: readdirSync(join(ui, 'src/app/routes')).sort(),
  });
}

export const SOURCE_CACHE: BuildCache = { dir: join(ROOT, 'node_modules/.cache/raven'), build: buildBrowser, settings: buildSettings };

/** A browser script built from source: the one kept on disk while what it was built from is unchanged, else built and kept. */
export async function cachedBuild(entry: BrowserEntry, cache: BuildCache = SOURCE_CACHE): Promise<string> {
  const file = join(cache.dir, `${entry}.json`);
  const settings = cache.settings(entry);
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Kept;
    if (kept.settings === settings && Object.entries(kept.files).every(([path, was]) => digestOf(path) === was)) return kept.text;
  } catch {
    // Nothing kept, or nothing that can be read: built again.
  }
  const built = await cache.build(entry);
  const kept: Kept = { settings, files: Object.fromEntries(built.files.map((path) => [path, digestOf(path)])), text: built.text };
  try {
    mkdirSync(cache.dir, { recursive: true });
    // Written beside it and moved into place, so that another process never reads half of it.
    const next = `${file}.${process.pid}`;
    writeFileSync(next, JSON.stringify(kept));
    renameSync(next, file);
  } catch {
    // Not kept: the next process builds it again.
  }
  return built.text;
}

const built = new Map<BrowserEntry, Promise<string>>();

/** A browser script: the one built into the binary, else built from source once for the life of the process. */
export function browserScript(entry: BrowserEntry): Promise<string> {
  const ready = embedded[entry];
  if (ready) return Promise.resolve(ready);
  let script = built.get(entry);
  if (!script) built.set(entry, (script = cachedBuild(entry)));
  return script;
}
