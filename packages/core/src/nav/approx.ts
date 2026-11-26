// Approximate navigation: `git grep` over the head tree. Always available, answers in milliseconds, and
// says it is approximate. A language server replaces these answers when it is ready (decision 0003).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NavLoc, NavResult } from '@paseo-review/protocol';
import { gitText } from '../git/exec.ts';
import type { Repo } from '../git/repo.ts';
import { lineCountOf, outline, partition } from '../syntax/outline.ts';
import { languageOf } from '../triage/classify.ts';

/** Hits read from git grep. Ranking happens on all of them, before anything is cut. */
const MAX_SCAN = 20_000;
/** References returned, after ranking. */
const MAX_REFS = 400;
const PREVIEW_LINES = 40;
const IDENT = /^[A-Za-z_$][\w$]*$/;

const escape = (s: string) => s.replace(/[$]/g, '\\$&');

/** Is this line a definition of `name`? Per language; anything else is a reference. */
export function isDefinition(path: string, text: string, name: string): boolean {
  const n = escape(name);
  const lang = languageOf(path);
  if (lang === 'go') {
    return new RegExp(`^\\s*func\\s+(\\([^)]*\\)\\s*)?${n}\\b|^\\s*(type|const|var)\\s+${n}\\b|^\\s*${n}(\\s*,\\s*\\w+)*\\s+[^=:(]*=[^=]|^\\s*${n}\\s*=[^=]|^\\s*${n}\\s+(interface|struct)\\b|^\\t${n}\\s+[\\w.*\\[\\]]+\\s*(//.*)?$`).test(text);
  }
  if (lang === 'sql') return new RegExp(`^--\\s*name:\\s*${n}\\b`).test(text);
  if (lang === 'typescript' || lang === 'tsx' || lang === 'javascript' || lang === 'jsx') {
    return new RegExp(`\\b(function\\*?|class|interface|type|enum|const|let|var)\\s+${n}\\b|^\\s*(public |private |protected |static |async |readonly )*${n}\\s*[(:=<]`).test(text);
  }
  if (lang === 'python') return new RegExp(`^\\s*(def|class)\\s+${n}\\b|^${n}\\s*=`).test(text);
  if (lang === 'rust') return new RegExp(`\\b(fn|struct|enum|trait|type|const|static|mod)\\s+${n}\\b`).test(text);
  return false;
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

export async function approxLookup(ctx: LookupContext, name: string, from?: { path: string; line?: number }): Promise<NavResult> {
  const empty: NavResult = { name, precision: 'approximate', definitions: [], references: [], truncated: false };
  if (!IDENT.test(name)) return empty;
  const specs = pathspecs(from?.path);
  const source = ctx.tree ? [ctx.tree] : ['--untracked'];
  const out = await gitText(['grep', '-n', '-w', '-I', '--full-name', '--no-color', '-e', name, ...source, ...(specs.length ? ['--', ...specs] : [])], { cwd: ctx.repo.root, okCodes: [1] });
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
  const definitions = hits.filter((h) => isDefinition(h.path, h.text, name)).sort((a, b) => near(a) - near(b) || kind(a) - kind(b));
  const defSet = new Set(definitions);
  const ranked = hits.filter((h) => !defSet.has(h)).sort((a, b) => near(a) - near(b) || a.path.localeCompare(b.path) || a.line - b.line);
  if (ranked.length > MAX_REFS) truncated = true;
  const references = ranked.slice(0, MAX_REFS);
  const first = definitions[0];
  return { ...empty, definitions: definitions.slice(0, 50), references, truncated, ...(first ? { preview: await preview(ctx, first) } : {}) };
}

/** The whole declaration around a definition, from the head tree, with its doc comment. */
async function preview(ctx: LookupContext, loc: NavLoc): Promise<NavResult['preview']> {
  const text = ctx.tree
    ? await gitText(['cat-file', 'blob', `${ctx.tree}:${loc.path}`], { cwd: ctx.repo.root }).catch(() => '')
    : await readFile(join(ctx.repo.root, loc.path), 'utf8').catch(() => '');
  const lines = text.split('\n');
  const part = partition(outline(languageOf(loc.path), text), lineCountOf(text))?.find((p) => loc.line >= p.start && loc.line <= p.end);
  let start = part ? part.start : Math.max(1, loc.line - 3);
  let end = part ? part.end : loc.line + 12;
  while (end > start && !lines[end - 1]?.trim()) end--;
  if (end - start + 1 > PREVIEW_LINES) {
    start = Math.max(start, loc.line - 4);
    end = start + PREVIEW_LINES - 1;
  }
  return { path: loc.path, start, lines: lines.slice(start - 1, end) };
}
