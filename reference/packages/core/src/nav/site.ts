// What stands around a clicked name, read from the one file it was clicked in: the text in front of
// it, the file's imports, and the declaration of a value in front of it. Text search cannot tell
// same-named symbols apart; these say where a name can be defined, and when it comes from outside the
// repository. There is no type checking here: a language server replaces these answers (decision 0003).

const isWord = (c: string | undefined) => !!c && /[\w$]/.test(c);
export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ID = '[A-Za-z_$][\\w$]*';

/** Where `name` starts in `line`: at `col` when it is there, else its first whole-word occurrence. */
export function wordAt(line: string, name: string, col?: number): number {
  if (col !== undefined && line.startsWith(name, col) && !isWord(line[col - 1]) && !isWord(line[col + name.length])) return col;
  const m = new RegExp(`(^|[^\\w$])${escapeRe(name)}(?![\\w$])`).exec(line);
  return m ? m.index + m[1]!.length : -1;
}

export interface Site {
  /** The name follows a dot: a package member, a field, a method or a property. */
  selector: boolean;
  /** In `q.name`, the plain name q. Absent for `a.q.name`, `f().name` and other expressions. */
  qualifier?: string;
  /** In `f(…).name` or `pkg.F(…).name`, the function called: `f` or `pkg.F`. */
  callee?: string;
}

/** What is in front of the name at `col` (or its first occurrence) on one line. */
export function siteAt(line: string, name: string, col?: number): Site {
  const at = wordAt(line, name, col);
  if (at < 0) return { selector: false };
  let lhs = line.slice(0, at).trimEnd();
  if (!lhs.endsWith('.')) return { selector: false };
  lhs = lhs.slice(0, lhs.endsWith('?.') ? -2 : -1).trimEnd();
  const q = new RegExp(`(${ID})$`).exec(lhs);
  if (q) return lhs.slice(0, q.index).trimEnd().endsWith('.') ? { selector: true } : { selector: true, qualifier: q[1]! };
  if (lhs.endsWith(')')) {
    const callee = calleeBefore(lhs);
    return callee ? { selector: true, callee } : { selector: true };
  }
  return { selector: true };
}

/** For text ending in a call `…f(args)`, the function called: `f` or `pkg.F`, not a member of a value. */
function calleeBefore(text: string): string | undefined {
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] === ')') depth++;
    else if (text[i] === '(' && --depth === 0) return new RegExp(`(?:^|[^\\w$.])((?:${ID}\\.)?${ID})\\s*$`).exec(text.slice(0, i))?.[1];
  }
  return undefined;
}

// ------------------------------------------------------------------ Go

export interface GoImport {
  path: string;
  /** The name written before the path, when there is one. */
  alias?: string;
}

/** A Go file's imports, read from before its first other declaration. Blank and dot imports are left out. */
export function goImports(text: string): GoImport[] {
  const end = text.search(/^(func|type|var|const)\b/m);
  const head = end < 0 ? text : text.slice(0, end);
  const out: GoImport[] = [];
  const add = (alias: string | undefined, path: string) => {
    if (alias !== '_' && alias !== '.') out.push({ path, ...(alias ? { alias } : {}) });
  };
  for (const m of head.matchAll(/^import\s+(?:(\w+|\.)\s+)?"([^"]+)"/gm)) add(m[1], m[2]!);
  for (const block of head.matchAll(/^import\s*\(([^)]*)\)/gm)) {
    for (const m of block[1]!.matchAll(/^\s*(?:(\w+|\.)\s+)?"([^"]+)"/gm)) add(m[1], m[2]!);
  }
  return out;
}

/**
 * Names a package is likely used by when imported without one: the last path element, without a
 * major version (`/v5`, `yaml.v3`) and without a `go-` or `-go` affix (`go-sqlite3` is `sqlite3`).
 */
export function goPackageNames(path: string): string[] {
  const parts = path.split('/');
  let last = parts.at(-1) ?? path;
  if (/^v\d+$/.test(last) && parts.length > 1) last = parts.at(-2)!;
  last = last.replace(/\.v\d+$/, '');
  const names = [last, last.replace(/^go-|-go$/g, ''), ...last.split(/[-.]/)].map((n) => n.replace(/\W/g, ''));
  return [...new Set(names)].filter((n) => /^[A-Za-z_]\w*$/.test(n));
}

/** The import path a qualifier names in this file, if it names an import. */
export function goImportFor(qualifier: string, imports: GoImport[]): string | undefined {
  const named = imports.find((i) => i.alias === qualifier);
  if (named) return named.path;
  const plain = imports.filter((i) => !i.alias);
  return (plain.find((i) => goPackageNames(i.path)[0] === qualifier) ?? plain.find((i) => goPackageNames(i.path).includes(qualifier)))?.path;
}

export function goPackageClause(text: string): string | undefined {
  return /^package\s+(\w+)/m.exec(text)?.[1];
}

export interface GoDecl {
  /** 0-based line of the declaration. */
  line: number;
  /** What the value was made from: the right side of `:=` or `=`. */
  rhs?: string;
  /** Its declared type: `var x T`, a parameter `x T`. */
  type?: string;
  /** The method receiver: its type is declared in this package. */
  receiver?: string;
}

const GO_TYPES = new Set('bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any map chan func struct interface'.split(' '));

/**
 * The declaration of `name` in the Go function around line `index` (0-based): a short variable
 * declaration, a var, a range variable, a parameter or the receiver. Looks back from that line to the
 * top of the function. Undefined when the name is not declared there, so it is a package-level name.
 */
export function goLocalDecl(lines: string[], index: number, name: string): GoDecl | undefined {
  const n = escapeRe(name);
  const list = `(?:\\w+\\s*,\\s*)*${n}(?:\\s*,\\s*\\w+)*`;
  const short = new RegExp(`^\\s*(?:\\}\\s*else\\s+)?(?:(?:if|for|switch)\\s+)?${list}\\s*:=\\s*(.*)$`);
  const varDecl = new RegExp(`^\\s+var\\s+${list}(?:\\s+([^=]+?))?\\s*(?:=\\s*(.*))?$`);
  const param = new RegExp(`[(,]\\s*${list}\\s+(?:\\.\\.\\.)?([\\w.*\\[\\]]+)`);
  const receiver = new RegExp(`^func\\s*\\(\\s*${n}\\s+\\*?(\\w+)`);
  for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
    const text = lines[i]!;
    const top = /^func\b/.test(text);
    if (!top && i < index && /^(\}|type\b|var\b|const\b|import\b)/.test(text)) return undefined;
    const s = short.exec(text);
    // A range variable is an element of what is ranged over: where it comes from is not on this line.
    if (s) return /^range\b/.test(s[1]!) ? { line: i } : { line: i, rhs: s[1]! };
    const v = varDecl.exec(text);
    if (v) return { line: i, ...(v[1] ? { type: v[1].trim() } : {}), ...(v[2] ? { rhs: v[2] } : {}) };
    if (/\bfunc\b/.test(text)) {
      const r = receiver.exec(text);
      if (r) return { line: i, receiver: r[1]! };
      const p = param.exec(text.replace(/^func\s*\([^)]*\)/, 'func'));
      if (p) return { line: i, type: p[1]! };
    }
    if (top) return undefined;
  }
  return undefined;
}

/** The 1-based first and last line of the top-level Go declaration around line `index` (0-based). */
export function goBlockRange(lines: string[], index: number): [number, number] {
  let start = Math.min(index, lines.length - 1);
  while (start > 0 && !/^(func|type|var|const)\b/.test(lines[start]!)) start--;
  let end = Math.max(index, start);
  while (end < lines.length - 1 && !/^[})]/.test(lines[end]!)) end++;
  return [start + 1, end + 1];
}

/** Where a Go value comes from, as its declaration shows it. */
export type GoOrigin =
  | { kind: 'package'; qualifier: string; certain: boolean; via: string }
  | { kind: 'local'; via: string };

/** Where the Go value `q`, used on line `index`, comes from: its declaration in the enclosing function. */
export function goOrigin(lines: string[], index: number, q: string): GoOrigin | undefined {
  const d = goLocalDecl(lines, index, q);
  if (!d) return undefined;
  if (d.receiver) return { kind: 'local', via: `${q} is a ${d.receiver}` };
  const type = d.type?.replace(/^(\[\]|\*)+/, '');
  if (type) {
    const m = /^(\w+)\.(\w+)$/.exec(type);
    if (m) return { kind: 'package', qualifier: m[1]!, certain: true, via: `${q} is a ${m[1]}.${m[2]}` };
    return /^\w+$/.test(type) && !GO_TYPES.has(type) ? { kind: 'local', via: `${q} is a ${type}` } : undefined;
  }
  return d.rhs ? goExprOrigin(d.rhs.trim(), q) : undefined;
}

/** Where the value of an expression comes from, from how it starts: `pkg.F(…)`, `&pkg.T{…}`, `T{…}`. */
export function goExprOrigin(expr: string, what: string): GoOrigin | undefined {
  let m = /^&?(\w+)\.(\w+)\s*\{/.exec(expr);
  if (m) return { kind: 'package', qualifier: m[1]!, certain: true, via: `${what} is a ${m[1]}.${m[2]}` };
  m = /^(\w+)\.(\w+)\s*\(/.exec(expr);
  if (m) return { kind: 'package', qualifier: m[1]!, certain: false, via: `${what} comes from ${m[1]}.${m[2]}` };
  m = /^&?([A-Za-z_]\w*)\s*\{/.exec(expr);
  if (m && !GO_TYPES.has(m[1]!)) return { kind: 'local', via: `${what} is a ${m[1]}` };
  return undefined;
}

// ------------------------------------------------------------------ TypeScript and JavaScript

export interface TsImport {
  spec: string;
  /** 'default', '*' for a namespace or CommonJS module, or the exported name. */
  imported: string;
}

/** The names a TypeScript or JavaScript file imports, by the name used in the file. */
export function tsImports(text: string): Map<string, TsImport> {
  const out = new Map<string, TsImport>();
  const named = (list: string, spec: string, sep: RegExp) => {
    for (const part of list.split(',')) {
      const m = new RegExp(`^\\s*(?:type\\s+)?(${ID})(?:${sep.source}(${ID}))?\\s*$`).exec(part);
      if (m) out.set(m[2] ?? m[1]!, { spec, imported: m[1]! });
    }
  };
  const esm = new RegExp(`\\bimport\\s+(?:type\\s+)?(?:(${ID})\\s*,?\\s*)?(?:\\*\\s*as\\s+(${ID})|\\{([^}]*)\\})?\\s*from\\s*['"]([^'"\\n]+)['"]`, 'g');
  for (const m of text.matchAll(esm)) {
    const spec = m[4]!;
    if (m[1]) out.set(m[1], { spec, imported: 'default' });
    if (m[2]) out.set(m[2], { spec, imported: '*' });
    if (m[3] !== undefined) named(m[3], spec, /\s+as\s+/);
  }
  const cjs = new RegExp(`\\b(?:const|let|var)\\s+(?:(${ID})|\\{([^}]*)\\})\\s*=\\s*require\\(\\s*['"]([^'"\\n]+)['"]\\s*\\)`, 'g');
  for (const m of text.matchAll(cjs)) {
    if (m[1]) out.set(m[1], { spec: m[3]!, imported: '*' });
    if (m[2] !== undefined) named(m[2], m[3]!, /\s*:\s*/);
  }
  return out;
}

/**
 * The nearest declaration of `name` at or before line `index` (0-based) in a TypeScript or JavaScript
 * file: a const, let or var (destructuring too), a parameter, a catch or loop variable, a function or a
 * class. Scopes are not followed, so this is the nearest one written above, which is usually the one.
 */
export function tsLocalDecl(lines: string[], index: number, name: string): number | undefined {
  const n = escapeRe(name);
  const decl = new RegExp(`\\b(?:(?:const|let|var)\\s+${n}|(?:function\\*?|class)\\s+${n}|catch\\s*\\(\\s*${n})(?![\\w$])`);
  const destructured = new RegExp(`\\b(?:const|let|var)\\s*(?=[{[])[^=]*?(?:[{[,:]\\s*|\\.\\.\\.)${n}\\s*[,}\\]=]`);
  const param = new RegExp(`[(,{]\\s*(?:\\.\\.\\.)?${n}\\s*\\??\\s*[:,)}=]`);
  for (let i = Math.min(index, lines.length - 1); i >= 0; i--) {
    const text = lines[i]!;
    if (decl.test(text) || destructured.test(text)) return i;
    if (/=>|\bfunction\b|^\s*(?:async\s+)?[\w$]+\s*\(.*\)\s*(?::[^{]*)?\{\s*$/.test(text) && param.test(text)) return i;
  }
  return undefined;
}
