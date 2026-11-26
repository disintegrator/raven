// Git attributes, evaluated by git itself, one scope at a time.
//
// `git check-attr` reports the merged result but not which file or line decided it, and the UI must say
// why each file is skipped. So each scope is evaluated in isolation, in a scratch bare repository that
// borrows the real object store through alternates:
//   shared  in-tree .gitattributes at a given commit (--source), nothing else
//   mine    a copy of $GIT_COMMON_DIR/info/attributes, nothing else
//   global  core.attributesFile (or ~/.config/git/attributes), nothing else
// Merging the scopes in git's own order (mine, then shared, then global) gives git's answer, and testing
// each rule line on its own gives the line that decided. Git does all pattern matching.
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { Rule } from '@paseo-review/protocol';
import { git, gitText } from '../git/exec.ts';
import { gitPath, type Repo } from '../git/repo.ts';

export const ATTRS = ['review', 'linguist-generated'] as const;
export type AttrName = (typeof ATTRS)[number];
export type AttrState = { kind: 'set' } | { kind: 'unset' } | { kind: 'value'; value: string };
export type AttrStates = Partial<Record<AttrName, AttrState>>;
export type FileScope = 'mine' | 'shared' | 'global';
export const SCOPE_ORDER: FileScope[] = ['mine', 'shared', 'global'];

const MATCH_ATTR = 'paseo-review-match';

export interface RuleLine {
  scope: FileScope;
  /** Display path: repository-relative for .gitattributes, absolute for the others. */
  file: string;
  line: number;
  pattern: string;
  /** The pattern rewritten relative to the repository root, for nested .gitattributes files. */
  rootPattern: string;
  /** Lines that use `!attr` reset the attribute; they appear here as undefined values. */
  attrs: Partial<Record<AttrName, AttrState | undefined>>;
  /** Precedence inside a scope: a higher rank overrides a lower one. */
  rank: number;
}

export const stateText = (s: AttrState) => (s.kind === 'value' ? s.value : s.kind);

/** Parses one attributes line, keeping only the attributes this tool reads. */
export function parseAttributesLine(text: string): { pattern: string; attrs: RuleLine['attrs'] } | undefined {
  const t = text.trim();
  if (!t || t.startsWith('#') || t.startsWith('[attr]')) return undefined;
  let pattern: string;
  let rest: string;
  if (t.startsWith('"')) {
    let i = 1;
    pattern = '';
    for (; i < t.length && t[i] !== '"'; i++) {
      if (t[i] === '\\' && i + 1 < t.length) {
        i++;
        pattern += t[i] === 'n' ? '\n' : t[i] === 't' ? '\t' : t[i];
      } else pattern += t[i];
    }
    rest = t.slice(i + 1);
  } else {
    const m = /^(\S+)\s*(.*)$/.exec(t);
    if (!m) return undefined;
    pattern = m[1]!;
    rest = m[2]!;
  }
  const attrs: RuleLine['attrs'] = {};
  for (const token of rest.split(/\s+/).filter(Boolean)) {
    let name = token;
    let state: AttrState | undefined;
    if (token.startsWith('-')) [name, state] = [token.slice(1), { kind: 'unset' }];
    else if (token.startsWith('!')) [name, state] = [token.slice(1), undefined];
    else if (token.includes('=')) {
      const eq = token.indexOf('=');
      [name, state] = [token.slice(0, eq), { kind: 'value', value: token.slice(eq + 1) }];
    } else state = { kind: 'set' };
    if ((ATTRS as readonly string[]).includes(name)) attrs[name as AttrName] = state;
  }
  return Object.keys(attrs).length ? { pattern, attrs } : undefined;
}

/** Rewrites a pattern from a nested .gitattributes so it means the same thing from the root. */
function rootRelative(dir: string, pattern: string): string {
  if (!dir) return pattern;
  const negated = pattern.startsWith('!');
  const body = negated ? pattern.slice(1) : pattern;
  const anchored = body.replace(/\/$/, '').includes('/');
  const rewritten = anchored ? `${dir}/${body.replace(/^\//, '')}` : `${dir}/**/${body}`;
  return negated ? `!${rewritten}` : rewritten;
}

const quotePattern = (p: string) => (/[\s"\\]/.test(p) ? `"${p.replace(/[\\"]/g, '\\$&')}"` : p);

export class AttrEvaluator {
  readonly repo: Repo;
  private scratch?: Promise<{ dir: string; emptyTree: string }>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(repo: Repo) {
    this.repo = repo;
  }

  private ensureScratch() {
    this.scratch ??= (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'paseo-review-attrs-'));
      await git(['init', '--bare', '--quiet', `--object-format=${this.repo.objectFormat}`, dir], { cwd: tmpdir() });
      await mkdir(join(dir, 'objects', 'info'), { recursive: true });
      await mkdir(join(dir, 'info'), { recursive: true });
      await writeFile(join(dir, 'objects', 'info', 'alternates'), join(this.repo.commonDir, 'objects') + '\n');
      const emptyTree = (await gitText(['hash-object', '-w', '-t', 'tree', '--stdin'], { cwd: tmpdir(), gitDir: dir })).trim();
      return { dir, emptyTree };
    })();
    return this.scratch;
  }

  async dispose(): Promise<void> {
    if (this.scratch) await rm((await this.scratch).dir, { recursive: true, force: true });
  }

  /** check-attr inside the scratch repository. Calls are serialised: they share its info/attributes. */
  private check(info: string, attributesFile: string, source: string | 'empty', paths: string[], names: readonly string[]) {
    const run = async () => {
      const { dir, emptyTree } = await this.ensureScratch();
      await writeFile(join(dir, 'info', 'attributes'), info);
      const out = await gitText(['check-attr', `--source=${source === 'empty' ? emptyTree : source}`, '-z', '--stdin', ...names], {
        cwd: tmpdir(),
        gitDir: dir,
        config: { 'core.attributesFile': attributesFile },
        env: { GIT_ATTR_NOSYSTEM: '1' },
        input: paths.join('\0') + '\0',
      });
      const result = new Map<string, Record<string, AttrState>>();
      const parts = out.split('\0');
      for (let i = 0; i + 2 < parts.length; i += 3) {
        const [path, name, info2] = [parts[i]!, parts[i + 1]!, parts[i + 2]!];
        if (info2 === 'unspecified') continue;
        const state: AttrState = info2 === 'set' ? { kind: 'set' } : info2 === 'unset' ? { kind: 'unset' } : { kind: 'value', value: info2 };
        (result.get(path) ?? result.set(path, {}).get(path)!)[name] = state;
      }
      return result;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => {});
    return next;
  }

  async globalAttributesFile(): Promise<string | undefined> {
    const configured = (await gitText(['config', '--path', '--get', 'core.attributesFile'], { cwd: this.repo.root, okCodes: [1] })).trim();
    if (configured) return configured;
    const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
    return join(base, 'git', 'attributes');
  }

  async mineAttributesFile(): Promise<string> {
    return gitPath(this.repo, 'info/attributes');
  }

  /** Attribute states per path for one scope. `source` is the commit whose .gitattributes apply. */
  async evaluate(scope: FileScope, paths: string[], source: string): Promise<Map<string, AttrStates>> {
    if (!paths.length) return new Map();
    if (scope === 'shared') return this.check('', '/dev/null', source, paths, ATTRS);
    if (scope === 'mine') {
      const file = await this.mineAttributesFile();
      const text = existsSync(file) ? await readFile(file, 'utf8') : '';
      return text.trim() ? this.check(text, '/dev/null', 'empty', paths, ATTRS) : new Map();
    }
    const file = await this.globalAttributesFile();
    return file && existsSync(file) ? this.check('', file, 'empty', paths, ATTRS) : new Map();
  }

  /** Every rule line that mentions review or linguist-generated, for one scope. */
  async ruleLines(scope: FileScope, source: string): Promise<RuleLine[]> {
    const lines: RuleLine[] = [];
    const collect = (file: string, text: string, dir: string, depth: number) => {
      text.split('\n').forEach((raw, i) => {
        const parsed = parseAttributesLine(raw);
        if (!parsed) return;
        lines.push({ scope, file, line: i + 1, pattern: parsed.pattern, rootPattern: rootRelative(dir, parsed.pattern), attrs: parsed.attrs, rank: depth * 1e6 + i });
      });
    };
    if (scope === 'shared') {
      const listing = await gitText(['ls-tree', '-r', '-z', '--name-only', source], { cwd: this.repo.root });
      const files = listing.split('\0').filter((p) => p === '.gitattributes' || p.endsWith('/.gitattributes'));
      for (const file of files) {
        const text = await gitText(['cat-file', 'blob', `${source}:${file}`], { cwd: this.repo.root });
        const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
        collect(file, text, dir, dir ? dir.split('/').length : 0);
      }
    } else {
      const file = scope === 'mine' ? await this.mineAttributesFile() : await this.globalAttributesFile();
      if (file && existsSync(file)) collect(file, await readFile(file, 'utf8'), '', 0);
    }
    return lines;
  }

  /** Which of `paths` each rule line matches, tested one line at a time. */
  async matches(rules: RuleLine[], paths: string[]): Promise<Map<RuleLine, Set<string>>> {
    const result = new Map<RuleLine, Set<string>>();
    for (const rule of rules) {
      const hits = await this.check(`${quotePattern(rule.rootPattern)} ${MATCH_ATTR}\n`, '/dev/null', 'empty', paths, [MATCH_ATTR]);
      result.set(rule, new Set(hits.keys()));
    }
    return result;
  }
}

export function toRule(line: RuleLine): Rule[] {
  return Object.entries(line.attrs).map(([attribute, state]) => ({
    scope: line.scope,
    file: line.file,
    line: line.line,
    pattern: line.pattern,
    attribute,
    value: state ? stateText(state) : 'unspecified',
  }));
}
