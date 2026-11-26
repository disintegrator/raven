// Approximate navigation: `git grep` over the head tree. Always available, answers in milliseconds, and
// says it is approximate. A language server replaces these answers when it is ready (decision 0003).
// A plan (plan.ts), read from the file the name was clicked in, narrows where definitions can be.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NavLoc, NavResult } from '@paseo-review/protocol';
import { gitText } from '../git/exec.ts';
import type { Repo } from '../git/repo.ts';
import { lineCountOf, outline, partition } from '../syntax/outline.ts';
import { languageOf } from '../triage/classify.ts';
import type { DefKind, LookupPlan } from './plan.ts';

/** Hits read from git grep. Ranking happens on all of them, before anything is cut. */
const MAX_SCAN = 20_000;
/** References returned, after ranking. */
const MAX_REFS = 400;
const PREVIEW_LINES = 40;
const IDENT = /^[A-Za-z_$][\w$]*$/;

const escape = (s: string) => s.replace(/[$]/g, '\\$&');

/**
 * What kind of definition of `name` this line is, if it is one; anything else is a use. Per language:
 * top is a package or module level declaration, member a field, method or property, local a
 * declaration inside a function, query a sqlc query (the source of a generated method).
 */
export function definitionKind(path: string, text: string, name: string): DefKind | undefined {
  const n = escape(name);
  const is = (re: string) => new RegExp(re).test(text);
  const lang = languageOf(path);
  if (lang === 'go') {
    if (is(`^func\\s+${n}\\b`) || is(`^(type|const|var)\\s+${n}\\b`)) return 'top';
    if (is(`^func\\s*\\([^)]*\\)\\s*${n}\\b`)) return 'member';
    // Inside a type ( … ), const ( … ) or var ( … ) group.
    if (is(`^\\t${n}\\s+(interface|struct)\\b`) || is(`^\\t${n}(\\s*,\\s*\\w+)*(\\s+[\\w.*\\[\\]]+)?\\s*=[^=]`)) return 'top';
    // An interface method, or a struct field (with a tag, or several names).
    if (is(`^\\t+${n}\\s*\\(`) || is(`^\\t+${n}(\\s*,\\s*\\w+)*\\s+[\\w.*\\[\\]]+(\\s+\`[^\`]*\`)?\\s*(//.*)?$`)) return 'member';
    if (is(`^\\s+(type|const|var)\\s+${n}\\b`)) return 'local';
    return undefined;
  }
  if (lang === 'sql') return is(`^--\\s*name:\\s*${n}\\b`) ? 'query' : undefined;
  if (lang === 'typescript' || lang === 'tsx' || lang === 'javascript' || lang === 'jsx') {
    if (is(`\\b(function\\*?|class|interface|type|enum|namespace|const|let|var)\\s+${n}(?![\\w$])`)) return /^\s/.test(text) ? 'local' : 'top';
    // A class member, an interface or type member, an object literal key, a method with its body.
    if (is(`^\\s*((public|private|protected|static|async|readonly|abstract|override|declare|get|set)\\s+)*${n}\\??\\s*(:|=(?!=)|<|\\([^)]*\\)\\s*(:[^;]*)?\\{\\s*$)`)) return 'member';
    return undefined;
  }
  if (lang === 'python') return is(`^\\s*(def|class)\\s+${n}\\b|^${n}\\s*=`) ? 'top' : undefined;
  if (lang === 'rust') return is(`\\b(fn|struct|enum|trait|type|const|static|mod)\\s+${n}\\b`) ? 'top' : undefined;
  return undefined;
}

/** Is this line a definition of `name`? */
export function isDefinition(path: string, text: string, name: string): boolean {
  return definitionKind(path, text, name) !== undefined;
}

export interface LookupContext {
  repo: Repo;
  /** The head tree to search, or undefined to search the working tree on disk (much faster). */
  tree?: string;
  /** Is this head line part of the change? Is this path part of the change? Is it generated? */
  changed(path: string, line: number): boolean;
  inChange(path: string): boolean;
  generated(path: string): boolean;
}

/** Files a lookup searches, from the language of the file it started in. Go reaches SQL for sqlc. */
function pathspecs(from: string | undefined): string[] {
  const lang = from ? languageOf(from) : undefined;
  if (lang === 'go') return ['*.go', '*.sql'];
  if (lang === 'sql') return ['*.sql', '*.go'];
  if (lang && ['typescript', 'tsx', 'javascript', 'jsx'].includes(lang)) return ['*.ts', '*.tsx', '*.mts', '*.cts', '*.js', '*.jsx', '*.mjs', '*.cjs'];
  if (lang === 'python') return ['*.py'];
  if (lang === 'rust') return ['*.rs'];
  return [];
}

const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);

const DEF_ORDER: Record<DefKind, number> = { query: 0, top: 0, member: 1, local: 2 };

export async function approxLookup(ctx: LookupContext, name: string, from?: { path: string; line?: number }, plan?: LookupPlan): Promise<NavResult> {
  const empty: NavResult = { name, precision: 'approximate', definitions: [], references: [], truncated: false };
  if (!IDENT.test(name)) return empty;
  const defName = plan?.defName && IDENT.test(plan.defName) ? plan.defName : name;
  const specs = pathspecs(from?.path);
  const source = ctx.tree ? [ctx.tree] : ['--untracked'];
  const patterns = defName === name ? ['-e', name] : ['-e', name, '-e', defName];
  const out = await gitText(['grep', '-n', '-w', '-I', '--full-name', '--no-color', ...patterns, ...source, ...(specs.length ? ['--', ...specs] : [])], { cwd: ctx.repo.root, okCodes: [1] });
  const prefix = ctx.tree ? `${ctx.tree}:` : '';
  const hits: NavLoc[] = [];
  let truncated = false;
  for (const raw of out.split('\n')) {
    if (!raw.startsWith(prefix)) continue;
    if (hits.length >= MAX_SCAN) {
      truncated = true;
      break;
    }
    const m = /^(.*?):(\d+):(.*)$/.exec(raw.slice(prefix.length));
    if (!m) continue;
    const [, path, num, text] = m;
    const line = Number(num);
    hits.push({ path: path!, line, text: text!.slice(0, 300), changed: ctx.changed(path!, line), inChange: ctx.inChange(path!), generated: ctx.generated(path!) });
  }
  // Closer to where the lookup started ranks first: same file, same package, the change, then the rest.
  // Among those, a sqlc query beats its generated method, and both beat tests.
  const near = (l: NavLoc) => (from && l.path === from.path ? 0 : from && dirOf(l.path) === dirOf(from.path) ? 1 : l.inChange ? 2 : 3);
  const kind = (l: NavLoc) => (languageOf(l.path) === 'sql' ? 0 : l.generated ? 2 : /_test\.|\.test\./.test(l.path) ? 3 : 1);
  const kinds = new Map<NavLoc, DefKind>();
  for (const h of hits) {
    const k = definitionKind(h.path, h.text, defName);
    if (k) kinds.set(h, k);
  }
  let definitions = hits.filter((h) => kinds.has(h) && (!plan?.def || plan.def(h, kinds.get(h)!)));
  let scope = plan?.scope;
  if (plan?.widen && !definitions.length) {
    definitions = hits.filter((h) => kinds.has(h));
    scope = undefined;
  }
  // A sqlc query comes first wherever it is: it is the source of the generated method and of the
  // interface methods in front of it, so it is what to review (plan: derivation resolvers).
  const query = (l: NavLoc) => (kinds.get(l) === 'query' ? 0 : 1);
  definitions.sort((a, b) => query(a) - query(b) || near(a) - near(b) || kind(a) - kind(b) || DEF_ORDER[kinds.get(a)!] - DEF_ORDER[kinds.get(b)!]);
  if (plan?.local && from) {
    const { line, text } = plan.local;
    const loc = hits.find((h) => h.path === from.path && h.line === line)
      ?? { path: from.path, line, text: text.slice(0, 300), changed: ctx.changed(from.path, line), inChange: ctx.inChange(from.path), generated: ctx.generated(from.path) };
    definitions = [loc, ...definitions.filter((d) => d !== loc)];
  }
  let sameName: NavLoc[] | undefined;
  if (plan?.outside) {
    if (!plan.outside.certain && definitions.length) sameName = definitions.slice(0, 30);
    definitions = [];
  }
  const defSet = new Set(definitions);
  // With a plan, a definition of something else is not a use of this name either.
  const use = new RegExp(`(^|[^\\w$])${escape(name)}(?![\\w$])`);
  const isRef = (h: NavLoc) => !defSet.has(h) && (!plan || (!kinds.has(h) && use.test(h.text) && (!plan.ref || plan.ref(h))));
  const ranked = hits.filter(isRef).sort((a, b) => near(a) - near(b) || a.path.localeCompare(b.path) || a.line - b.line);
  if (ranked.length > MAX_REFS) truncated = true;
  const references = ranked.slice(0, MAX_REFS);
  const first = definitions[0];
  return {
    ...empty, definitions: definitions.slice(0, 50), references, truncated,
    ...(first ? { preview: await preview(ctx, first) } : {}),
    ...(scope && !plan?.outside ? { scope } : {}),
    ...(plan?.outside ? { outside: plan.outside } : {}),
    ...(sameName ? { sameName } : {}),
  };
}

/** The whole declaration around a definition, from the head tree, with its doc comment. */
export async function preview(ctx: LookupContext, loc: Pick<NavLoc, 'path' | 'line'>): Promise<NonNullable<NavResult['preview']>> {
  const text = ctx.tree
    ? await gitText(['cat-file', 'blob', `${ctx.tree}:${loc.path}`], { cwd: ctx.repo.root }).catch(() => '')
    : await readFile(join(ctx.repo.root, loc.path), 'utf8').catch(() => '');
  return { path: loc.path, ...declarationAround(loc.path, text, loc.line) };
}

/** The lines of the declaration a line is in, with its doc comment; a long one is cut to a screenful around the line. */
export function declarationAround(path: string, text: string, line: number): { start: number; lines: string[] } {
  const lines = text.split('\n');
  const part = partition(outline(languageOf(path), text), lineCountOf(text))?.find((p) => line >= p.start && line <= p.end);
  let start = part ? part.start : Math.max(1, line - 3);
  let end = part ? part.end : line + 12;
  while (end > start && !lines[end - 1]?.trim()) end--;
  if (end - start + 1 > PREVIEW_LINES) {
    start = Math.max(start, line - 4);
    end = start + PREVIEW_LINES - 1;
  }
  return { start, lines: lines.slice(start - 1, end) };
}

/**
 * The sqlc queries named `name`: the source of a generated Go method, which is what to review. No
 * language server follows this last step, so it is taken from the SQL whoever answers the lookup.
 */
export async function sqlcQueries(ctx: LookupContext, name: string): Promise<NavLoc[]> {
  if (!IDENT.test(name)) return [];
  const source = ctx.tree ? [ctx.tree] : ['--untracked'];
  const out = await gitText(['grep', '-n', '-I', '--full-name', '--no-color', '-E', '-e', `^--[[:space:]]*name:[[:space:]]*${escape(name)}([^[:alnum:]_]|$)`, ...source, '--', '*.sql'], { cwd: ctx.repo.root, okCodes: [1] }).catch(() => '');
  const prefix = ctx.tree ? `${ctx.tree}:` : '';
  const found: NavLoc[] = [];
  for (const raw of out.split('\n')) {
    const m = raw.startsWith(prefix) ? /^(.*?):(\d+):(.*)$/.exec(raw.slice(prefix.length)) : null;
    if (!m) continue;
    const line = Number(m[2]);
    found.push({ path: m[1]!, line, text: m[3]!.slice(0, 300), changed: ctx.changed(m[1]!, line), inChange: ctx.inChange(m[1]!), generated: ctx.generated(m[1]!) });
  }
  return found;
}
