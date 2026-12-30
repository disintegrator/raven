// What a lookup needs to know about the repository as a whole: its Go modules (to tell an import of
// this repository from a dependency) and its JavaScript packages and their dependencies. Read once per
// change set from go.mod and package.json files in the head tree.
import { posix } from 'node:path';
import { readBlobs } from '../git/blobs.ts';
import { git } from '../git/exec.ts';
import type { Repo } from '../git/repo.ts';

export interface ProjectIndex {
  /** Each go.mod: its module path, and its directory ('' for the root, else ending in '/'). */
  goModules: Array<{ path: string; dir: string }>;
  /** JavaScript packages in the repository: name to directory ('' or ending in '/'). */
  jsPackages: Map<string, string>;
  /** Every package any package.json in the repository depends on. */
  jsDeps: Set<string>;
}

export async function projectIndex(repo: Repo, tree: string): Promise<ProjectIndex> {
  const listing = (await git(['ls-tree', '-r', '-z', '--full-tree', tree], { cwd: repo.root })).toString('utf8');
  const files: Array<{ sha: string; path: string }> = [];
  for (const entry of listing.split('\0')) {
    const tab = entry.indexOf('\t');
    const path = entry.slice(tab + 1);
    if (tab < 0 || !/(^|\/)(go\.mod|package\.json)$/.test(path) || /(^|\/)(node_modules|vendor|testdata)\//.test(path)) continue;
    const [, type, sha] = entry.slice(0, tab).split(' ');
    if (type === 'blob' && sha) files.push({ sha, path });
  }
  const blobs = await readBlobs(repo, [...new Set(files.map((f) => f.sha))]);
  const index: ProjectIndex = { goModules: [], jsPackages: new Map(), jsDeps: new Set() };
  for (const f of files) {
    const text = blobs.get(f.sha)?.toString('utf8') ?? '';
    const dir = f.path.slice(0, f.path.lastIndexOf('/') + 1);
    if (f.path.endsWith('go.mod')) {
      const m = /^module\s+"?([^\s"]+)"?/m.exec(text);
      if (m) index.goModules.push({ path: m[1]!, dir });
      continue;
    }
    try {
      const pkg = JSON.parse(text) as Record<string, unknown>;
      if (typeof pkg.name === 'string') index.jsPackages.set(pkg.name, dir);
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const deps = pkg[field];
        if (deps && typeof deps === 'object') for (const dep of Object.keys(deps)) index.jsDeps.add(dep);
      }
    } catch {
      // Not JSON (a template with placeholders): it names nothing.
    }
  }
  return index;
}

/** Where an import points. */
export type ImportTarget =
  /** In this repository: a package directory ('' or ending in '/'), or the files a relative import can be. */
  | { where: 'repo'; dir: string }
  | { where: 'repo'; files: string[] }
  /** A path alias (`@/components/Button`): in this repository, at a path ending like this. */
  | { where: 'alias'; suffix: string }
  /** Outside: the standard library (Go) or Node's built-in modules, or a third-party package. */
  | { where: 'std' | 'dependency'; module: string; certain: boolean };

/** Where a Go import path is: a package of a module in this repository, the standard library, or a dependency. */
export function goImportTarget(path: string, modules: ProjectIndex['goModules']): ImportTarget {
  let best: ProjectIndex['goModules'][number] | undefined;
  for (const m of modules) if ((path === m.path || path.startsWith(`${m.path}/`)) && (!best || m.path.length > best.path.length)) best = m;
  if (best) {
    const rest = path.slice(best.path.length + 1);
    return { where: 'repo', dir: rest ? `${best.dir}${rest}/` : best.dir };
  }
  // The standard library's paths have no dot in their first element; every module path outside it does.
  return { where: path.split('/')[0]!.includes('.') ? 'dependency' : 'std', module: path, certain: true };
}

const NODE_BUILTINS = new Set(
  'assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys test timers tls trace_events tty url util v8 vm wasi worker_threads zlib'.split(' '),
);
const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.d.ts', '.js', '.jsx', '.mjs', '.cjs'];

/** Where a TypeScript or JavaScript module specifier points, imported from the file `from`. */
export function tsImportTarget(spec: string, from: string, index: ProjectIndex): ImportTarget {
  if (spec.startsWith('.')) {
    const base = posix.normalize(posix.join(posix.dirname(from), spec));
    const stem = base.replace(/\.(m|c)?jsx?$/, '');
    return { where: 'repo', files: [...new Set([base, ...JS_EXTS.map((e) => stem + e), ...JS_EXTS.map((e) => `${stem}/index${e}`)])] };
  }
  if (spec.startsWith('node:') || NODE_BUILTINS.has(spec.split('/')[0]!)) return { where: 'std', module: spec, certain: true };
  if (/^([@~]\/|#)/.test(spec)) return { where: 'alias', suffix: spec.replace(/^([@~]\/|#)/, '') };
  const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!;
  const dir = index.jsPackages.get(pkg);
  if (dir !== undefined) return { where: 'repo', dir };
  // A bare name no package.json lists can still be a baseUrl import of this repository: not certain.
  return { where: 'dependency', module: pkg, certain: index.jsDeps.has(pkg) };
}
