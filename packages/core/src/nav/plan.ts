// Where to look for a clicked name, from the file it was clicked in. The plan narrows the approximate
// text search: a same-named symbol elsewhere stops being offered as the definition, and a name from
// outside the repository says so, instead of landing on a same-named symbol inside it.
//
// Go: `pkg.Name` is a member of the imported package (outside, or one directory of this repository);
// `value.Name` is a field or method, whose package the value's declaration can show; `Name` alone is
// a local of the enclosing function or a name of this package (this directory).
// TypeScript and JavaScript: `ns.name` and imported names belong to the module imported from;
// `value.name` is a property or method; any other `name` is declared in this file, or is a global.
import type { NavLoc, NavOutside } from '@paseo-review/protocol';
import { languageOf } from '../triage/classify.ts';
import { goImportTarget, tsImportTarget, type ImportTarget, type ProjectIndex } from './project.ts';
import {
  escapeRe, goBlockRange, goImportFor, goImports, goLocalDecl, goOrigin, goPackageClause, siteAt, tsImports, tsLocalDecl,
  type GoOrigin, type Site, type TsImport,
} from './site.ts';

export type DefKind = 'top' | 'member' | 'query' | 'local';

export interface LookupPlan {
  /** In words, where definitions are looked for: "package ci/cmd/shard", "this file". */
  scope?: string;
  /** Keeps a definition found by the search. */
  def?: (loc: NavLoc, kind: DefKind) => boolean;
  /** Keeps a reference found by the search. */
  ref?: (loc: NavLoc) => boolean;
  /** When no definition is in scope, offer every one the search found (a path alias not followed). */
  widen?: boolean;
  /** Look for definitions of this name: the file imports the name under another. */
  defName?: string;
  /** A declaration in the clicked file itself, ahead of anything the search finds: a local variable. */
  local?: { line: number; text: string };
  outside?: NavOutside;
}

export interface PlanInput {
  name: string;
  path: string;
  /** The clicked file's text, from the side of the diff the name was clicked on. */
  text: string;
  /** 1-based line of the click. */
  line: number;
  /** Column the name starts at; its first occurrence on the line when absent. */
  col?: number;
  /** The text is the base side, whose line numbers are not the head's: no local declaration is offered. */
  oldSide?: boolean;
  project(): Promise<ProjectIndex>;
}

const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);
const dirName = (dir: string) => (dir ? dir.slice(0, -1) : 'the repository root');
/** "package ci/cmd/shard", or for a package that is the repository's top folder, "the package at the repository root". */
const packageName = (dir: string) => (dir ? `package ${dir.slice(0, -1)}` : 'the package at the repository root');
const end = (name: string) => `${escapeRe(name)}(?![\\w$])`;
/** `name` not after a dot: a use inside its own package or file. */
const bare = (name: string) => new RegExp(`(^|[^\\w$.])${end(name)}`);
/** `q.name`, for one of the qualifiers. */
const qualified = (quals: string[], name: string) => new RegExp(`(^|[^\\w$.])(${quals.map(escapeRe).join('|')})\\s*\\??\\.\\s*${end(name)}`);
/** `.name`: a field, method or property used. */
const memberUse = (name: string) => new RegExp(`\\.\\s*${end(name)}`);
const isGo = (l: NavLoc) => l.path.endsWith('.go');
const isJs = (l: NavLoc) => /\.(m|c)?[jt]sx?$/.test(l.path);

export async function planLookup(input: PlanInput): Promise<LookupPlan | undefined> {
  const lines = input.text.split('\n');
  const line = lines[input.line - 1];
  if (line === undefined) return undefined;
  const site = siteAt(line, input.name, input.col);
  const lang = languageOf(input.path);
  if (lang === 'go') return planGo(input, lines, site);
  if (lang === 'typescript' || lang === 'tsx' || lang === 'javascript' || lang === 'jsx') return planJs(input, lines, site);
  return undefined;
}

// ------------------------------------------------------------------ Go

async function planGo(input: PlanInput, lines: string[], site: Site): Promise<LookupPlan> {
  const { name, path } = input;
  const index = input.line - 1;
  const imports = goImports(input.text);
  const modules = async () => (await input.project()).goModules;
  const outside = (target: ImportTarget, extra: Partial<NavOutside> = {}): NavOutside | undefined =>
    target.where === 'std' || target.where === 'dependency'
      ? { module: target.module, kind: target.where, certain: target.certain, docs: `https://pkg.go.dev/${target.module}`, ...extra }
      : undefined;

  // pkg.Name: a member of an imported package, unless a local value shadows the package's name.
  const q = site.qualifier;
  const pkgPath = q && !goLocalDecl(lines, index, q) ? goImportFor(q, imports) : undefined;
  if (q && pkgPath) {
    const target = goImportTarget(pkgPath, await modules());
    const out = outside(target, { docs: `https://pkg.go.dev/${pkgPath}#${name}` });
    if (out) return { outside: out, ref: (l) => qualified([q], name).test(l.text) };
    if ('dir' in target) {
      return {
        scope: packageName(target.dir),
        def: (l, kind) => isGo(l) && dirOf(l.path) === target.dir && kind === 'top',
        ref: (l) => qualified([q], name).test(l.text) || (dirOf(l.path) === target.dir && bare(name).test(l.text)),
      };
    }
  }

  // value.Name: a field or method. The value's declaration can show whose.
  if (site.selector) {
    let origin: GoOrigin | undefined;
    if (q) origin = goOrigin(lines, index, q);
    else if (site.callee?.includes('.')) origin = { kind: 'package', qualifier: site.callee.split('.')[0]!, certain: false, via: `it is called on what ${site.callee} returns` };
    const members = (dir: string | undefined, via?: string): LookupPlan => ({
      scope: dir === undefined ? 'fields and methods' : `fields and methods in ${packageName(dir)}${via ? `, as ${via}` : ''}`,
      // A sqlc query is the source of the method generated from it, wherever the query file is.
      def: (l, kind) => kind === 'query' || (kind === 'member' && isGo(l) && (dir === undefined || dirOf(l.path) === dir)),
      ref: (l) => memberUse(name).test(l.text),
    });
    if (origin?.kind === 'local') return members(dirOf(path), origin.via);
    const importPath = origin?.kind === 'package' ? goImportFor(origin.qualifier, imports) : undefined;
    if (origin?.kind === 'package' && importPath) {
      const target = goImportTarget(importPath, await modules());
      const out = outside(target, { certain: origin.certain, via: origin.via });
      if (out) return { outside: out, def: (l, kind) => kind === 'member' && isGo(l), ref: (l) => l.path === path && memberUse(name).test(l.text) };
      if ('dir' in target) return members(target.dir, origin.via);
    }
    return members(undefined);
  }

  // Name alone: a local of the enclosing function, else a name of this package (this directory).
  const local = input.oldSide ? undefined : goLocalDecl(lines, index, name);
  if (local) {
    const [first, last] = goBlockRange(lines, index);
    return {
      scope: 'the enclosing function',
      local: { line: local.line + 1, text: lines[local.line]! },
      def: () => false,
      ref: (l) => l.path === path && l.line >= first && l.line <= last && bare(name).test(l.text),
    };
  }
  const dir = dirOf(path);
  const pkg = goPackageClause(input.text);
  return {
    scope: packageName(dir),
    def: (l, kind) => isGo(l) && dirOf(l.path) === dir && kind !== 'local',
    ref: (l) => (dirOf(l.path) === dir && bare(name).test(l.text)) || (!!pkg && pkg !== 'main' && qualified([pkg], name).test(l.text)),
  };
}

// ------------------------------------------------------------------ TypeScript and JavaScript

async function planJs(input: PlanInput, lines: string[], site: Site): Promise<LookupPlan> {
  const { name, path } = input;
  const index = input.line - 1;
  const imports = tsImports(input.text);
  const members: LookupPlan = { scope: 'properties and methods', def: (l, kind) => kind === 'member' && isJs(l), ref: (l) => memberUse(name).test(l.text) };

  // ns.name, ns imported: a member of what that module exports.
  if (site.qualifier) {
    const q = site.qualifier;
    const imp = imports.get(q);
    if (!imp || tsLocalDecl(lines, index, q) !== undefined) return members;
    return { ...(await fromModule(input, imp, name)), ref: (l) => qualified([q], name).test(l.text) };
  }
  if (site.selector) return members;

  // name alone: imported, else declared in this file. A name declared nowhere here is a global.
  const imp = imports.get(name);
  if (imp) return fromModule(input, imp, imp.imported === 'default' || imp.imported === '*' ? name : imp.imported);
  const local = input.oldSide ? undefined : tsLocalDecl(lines, index, name);
  // An indented declaration (inside a function) is only used in this file; a module-level one may be imported.
  const inner = local !== undefined && /^\s/.test(lines[local]!);
  return {
    scope: 'this file',
    def: (l) => l.path === path,
    ...(local !== undefined ? { local: { line: local + 1, text: lines[local]! } } : {}),
    ...(inner ? { ref: (l: NavLoc) => l.path === path } : {}),
  };
}

/** Where a name imported from a module is defined: outside, or in the files the module can be. */
async function fromModule(input: PlanInput, imp: TsImport, defName: string): Promise<LookupPlan> {
  const target = tsImportTarget(imp.spec, input.path, await input.project());
  const base = defName === input.name ? {} : { defName };
  if (target.where === 'std' || target.where === 'dependency') {
    const docs = target.where === 'std'
      ? `https://nodejs.org/api/${target.module.replace(/^node:/, '').split('/')[0]}.html`
      : `https://www.npmjs.com/package/${target.module}`;
    return { outside: { module: target.module, kind: target.where, certain: target.certain, docs }, def: (l) => isJs(l), ...base };
  }
  if (target.where === 'alias') {
    const tail = `/${target.suffix}`;
    const stem = (p: string) => `/${p.replace(/(\.d)?\.[^./]+$/, '')}`;
    return { scope: `module ${imp.spec}`, widen: true, def: (l, kind) => kind !== 'local' && (stem(l.path).endsWith(tail) || stem(l.path).endsWith(`${tail}/index`)), ...base };
  }
  if ('files' in target) {
    const files = new Set(target.files);
    return { scope: `module ${imp.spec}`, def: (l, kind) => kind !== 'local' && files.has(l.path), ...base };
  }
  const dir = 'dir' in target ? target.dir : '';
  return { scope: `package ${imp.spec} (${dirName(dir)})`, def: (l, kind) => kind !== 'local' && isJs(l) && l.path.startsWith(dir), ...base };
}
