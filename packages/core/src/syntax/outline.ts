// Top-level declarations of a file, from a syntax tree. Each declaration starts at its doc comment, and
// the declarations partition the file: one runs until the next one starts. A partition means every
// changed line belongs to exactly one declaration, which keeps the coverage invariant cheap.
import type { SyntaxNode } from '@lezer/common';
import { parser as goParser } from '@lezer/go';
import { parser as jsParser } from '@lezer/javascript';
import type { SegmentKind } from '@paseo-review/protocol';

export interface Decl {
  name: string;
  kind: SegmentKind;
  /** 1-based first line, including a doc comment directly above. */
  start: number;
}

export interface Part extends Decl {
  /** 1-based last line of the partition. */
  end: number;
}

const tsParser = jsParser.configure({ dialect: 'ts' });
const tsxParser = jsParser.configure({ dialect: 'ts jsx' });
const jsxParser = jsParser.configure({ dialect: 'jsx' });

/** Declarations for languages with an outline; undefined means review the file as one unit. */
export function outline(language: string | undefined, text: string): Decl[] | undefined {
  switch (language) {
    case 'go': return treeDecls(text, goParser.parse(text).topNode, goDecl);
    case 'typescript': return treeDecls(text, tsParser.parse(text).topNode, jsDecl);
    case 'tsx': return treeDecls(text, tsxParser.parse(text).topNode, jsDecl);
    case 'jsx': return treeDecls(text, jsxParser.parse(text).topNode, jsDecl);
    case 'javascript': return treeDecls(text, jsParser.parse(text).topNode, jsDecl);
    case 'sql': return sqlDecls(text);
    case 'markdown': return markdownDecls(text);
    default: return undefined;
  }
}

/** Turns declarations into a partition of lines 1..lineCount. */
export function partition(decls: Decl[] | undefined, lineCount: number): Part[] | undefined {
  if (!decls?.length || lineCount === 0) return undefined;
  const sorted: Decl[] = [];
  for (const d of decls) if (!sorted.length || d.start > sorted.at(-1)!.start) sorted.push({ ...d });
  sorted[0]!.start = 1;
  return sorted.map((d, i) => ({ ...d, end: i + 1 < sorted.length ? sorted[i + 1]!.start - 1 : lineCount }));
}

export function lineCountOf(text: string): number {
  if (!text) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return text.endsWith('\n') ? n - 1 : n;
}

type DeclOf = (node: SyntaxNode, text: string) => Omit<Decl, 'start'>;

function treeDecls(text: string, top: SyntaxNode, declOf: DeclOf): Decl[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  const lineAt = (pos: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const decls: Decl[] = [];
  let commentStart: number | undefined;
  let commentEnd = -1;
  for (let node = top.firstChild; node; node = node.nextSibling) {
    const first = lineAt(node.from);
    if (node.name === 'LineComment' || node.name === 'BlockComment') {
      const ownsLine = text.slice(starts[first - 1]!, node.from).trim() === '';
      if (!ownsLine) continue; // a trailing comment belongs to the code before it
      if (commentStart === undefined || first > commentEnd + 1) commentStart = first;
      commentEnd = lineAt(node.to);
      continue;
    }
    const start = commentStart !== undefined && commentEnd >= first - 1 ? commentStart : first;
    commentStart = undefined;
    const decl = { ...declOf(node, text), start };
    const previous = decls.at(-1);
    if (previous && previous.name === decl.name && decl.name.startsWith('~')) continue; // merge runs of imports or statements
    decls.push(decl);
  }
  return decls;
}

const textOf = (node: SyntaxNode | null | undefined, text: string) => (node ? text.slice(node.from, node.to) : '');
const squash = (s: string, max = 60) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};
const children = (node: SyntaxNode, name?: string) => {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (!name || c.name === name) out.push(c);
  return out;
};
const listName = (names: string[]) => (names.length <= 1 ? names[0] ?? '' : `(${names.slice(0, 3).join(',')}${names.length > 3 ? ',…' : ''})`);

function goDecl(node: SyntaxNode, text: string): Omit<Decl, 'start'> {
  switch (node.name) {
    case 'PackageClause': return { name: '~package', kind: 'package' };
    case 'ImportDecl': return { name: '~imports', kind: 'imports' };
    case 'FunctionDecl': return { name: textOf(node.getChild('DefName'), text) || squash(textOf(node, text), 40), kind: 'func' };
    case 'MethodDecl': {
      const receiver = textOf(node.getChild('Parameters'), text).replace(/^\(|\)$/g, '').trim();
      const type = (receiver.split(/\s+/).at(-1) ?? '').replace(/\[.*\]$/, '');
      return { name: `(${type}).${textOf(node.getChild('FieldName'), text)}`, kind: 'method' };
    }
    case 'TypeDecl':
    case 'ConstDecl':
    case 'VarDecl': {
      const kind: SegmentKind = node.name === 'TypeDecl' ? 'type' : node.name === 'ConstDecl' ? 'const' : 'var';
      const specName = node.name === 'TypeDecl' ? 'TypeSpec' : node.name === 'ConstDecl' ? 'ConstSpec' : 'VarSpec';
      const specList = node.getChild('SpecList');
      const specs = specList ? children(specList, specName) : children(node, specName);
      const names = specs.flatMap((spec) => {
        const own = children(spec, 'DefName').map((n) => textOf(n, text));
        return own.length && own.every((n) => n === '_') ? [squash(textOf(spec, text), 50)] : own;
      });
      return { name: listName(names) || squash(textOf(node, text), 40), kind };
    }
    default: return { name: '~statements', kind: 'statements' };
  }
}

function jsDecl(node: SyntaxNode, text: string): Omit<Decl, 'start'> {
  if (node.name === 'ImportDeclaration') return { name: '~imports', kind: 'imports' };
  let decl = node;
  if (node.name === 'ExportDeclaration') {
    const inner = children(node).find((c) => c.name.endsWith('Declaration'));
    if (!inner) return children(node, 'default').length ? { name: 'default', kind: 'const' } : { name: '~exports', kind: 'statements' };
    decl = inner;
  }
  const ident = (n: SyntaxNode) => textOf(n.getChild('VariableDefinition') ?? n.getChild('TypeDefinition') ?? n.getChild('PropertyDefinition'), text);
  switch (decl.name) {
    case 'FunctionDeclaration': return { name: ident(decl) || 'default', kind: 'func' };
    case 'ClassDeclaration': return { name: ident(decl) || 'default', kind: 'class' };
    case 'InterfaceDeclaration': return { name: ident(decl), kind: 'interface' };
    case 'TypeAliasDeclaration': return { name: ident(decl), kind: 'type' };
    case 'EnumDeclaration': return { name: ident(decl), kind: 'enum' };
    case 'VariableDeclaration': {
      const names = children(decl, 'VariableDefinition').map((n) => textOf(n, text));
      const keyword = textOf(decl.firstChild, text);
      return { name: listName(names) || squash(textOf(decl, text), 40), kind: keyword === 'const' ? 'const' : 'var' };
    }
    default: return { name: '~statements', kind: 'statements' };
  }
}

/** sqlc query files: one declaration per "-- name: Query :kind" block. */
function sqlDecls(text: string): Decl[] | undefined {
  const decls: Decl[] = [];
  text.split('\n').forEach((line, i) => {
    const m = /^--\s*name:\s*([A-Za-z_]\w*)/.exec(line);
    if (m) decls.push({ name: m[1]!, kind: 'query', start: i + 1 });
  });
  if (!decls.length) return undefined;
  if (decls[0]!.start > 1) decls.unshift({ name: '~header', kind: 'statements', start: 1 });
  return decls;
}

/** Markdown: one declaration per heading, ignoring fenced code. */
function markdownDecls(text: string): Decl[] | undefined {
  const decls: Decl[] = [];
  let fence: string | undefined;
  text.split('\n').forEach((line, i) => {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) fence = fence === f[1] ? undefined : fence ?? f[1];
    if (fence) return;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) decls.push({ name: h[2]!, kind: 'section', start: i + 1 });
  });
  if (!decls.length) return undefined;
  if (decls[0]!.start > 1) decls.unshift({ name: '~preamble', kind: 'section', start: 1 });
  return decls;
}
