// The questions a lookup asks a language server, and its answers in one plain shape. Servers answer the
// same question in several forms (one place, a list, links with ranges); they are flattened here.
import { fileURLToPath } from 'node:url';
import type { Session } from './session.ts';

/** A place a server pointed at. Lines and characters count from 0, characters in UTF-16 units, as in the protocol. */
export interface Place {
  uri: string;
  line: number;
  character: number;
}

export interface Hover {
  /** The declaration as the server prints it: a signature or a type. */
  signature?: string;
  /** Its documentation, as plain text. */
  doc?: string;
  /** A documentation page the server linked to. */
  link?: string;
}

export interface Answers {
  definitions: Place[];
  references: Place[];
  implementations: Place[];
  hover?: Hover;
  /** Questions the server could not answer, with why: a server that lacks one of them still gives the rest. */
  failed: string[];
}

interface Range {
  start?: { line?: number; character?: number };
}

interface LocationLike {
  uri?: string;
  range?: Range;
  targetUri?: string;
  targetRange?: Range;
  targetSelectionRange?: Range;
}

/** One place, a list of places or a list of links: all become a list of places. */
export function places(result: unknown): Place[] {
  const list = Array.isArray(result) ? result : result ? [result] : [];
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const item of list as LocationLike[]) {
    if (!item || typeof item !== 'object') continue;
    const uri = item.targetUri ?? item.uri;
    const start = (item.targetSelectionRange ?? item.targetRange ?? item.range)?.start;
    if (typeof uri !== 'string' || typeof start?.line !== 'number') continue;
    const place = { uri, line: start.line, character: start.character ?? 0 };
    const key = `${place.uri}\0${place.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(place);
  }
  return out;
}

const MAX_SIGNATURE = 1500;
const MAX_DOC = 2500;

/** A hover answer, which may be text, marked code, a list of either, or Markdown, split into code and prose. */
export function hoverOf(result: unknown): Hover | undefined {
  const contents = (result as { contents?: unknown } | null)?.contents;
  if (contents === undefined || contents === null) return undefined;
  const parts = Array.isArray(contents) ? contents : [contents];
  const markdown = parts.map((part) => {
    if (typeof part === 'string') return part;
    const p = part as { language?: string; value?: string; kind?: string };
    if (typeof p.value !== 'string') return '';
    if (p.language) return `\`\`\`${p.language}\n${p.value}\n\`\`\``;
    return p.kind === 'plaintext' ? p.value.replace(/```/g, "'''") : p.value;
  }).join('\n\n');
  const code: string[] = [];
  let prose = markdown.replace(/```[\w+-]*\n([\s\S]*?)\n?```/g, (_all, body: string) => {
    code.push(body.trimEnd());
    return '\n';
  });
  const link = /\]\((https?:\/\/[^)\s]+)\)/.exec(prose)?.[1];
  prose = prose
    .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, '')        // rules between sections
    .replace(/^\s*\[[^\]]*\]\([^)]*\)\s*$/gm, '')         // a line that is only a link (kept in `link`)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')              // other links: their text
    .replace(/\\([\\`*_{}[\]()#+\-.!<>|])/g, '$1')        // escaped punctuation
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // A server may put the declaration first and what it belongs to after; the first block is the declaration.
  const signature = code.filter(Boolean).join('\n\n').slice(0, MAX_SIGNATURE);
  if (!signature && !prose) return undefined;
  return {
    ...(signature ? { signature } : {}),
    ...(prose ? { doc: prose.length > MAX_DOC ? `${prose.slice(0, MAX_DOC).trimEnd()}…` : prose } : {}),
    ...(link ? { link } : {}),
  };
}

/** Asks where a name is defined, used and implemented, and what the server knows about it, all at once. */
export async function ask(session: Session, uri: string, line: number, character: number, signal?: AbortSignal): Promise<Answers> {
  const at = { textDocument: { uri }, position: { line, character } };
  const failed: string[] = [];
  const one = async <T>(what: string | undefined, method: string, params: unknown, read: (result: unknown) => T, empty: T): Promise<T> => {
    try {
      return read(await session.request(method, params, signal));
    } catch (err) {
      // The server stopping fails the whole lookup; one question refused does not.
      if (!session.running || signal?.aborted) throw err;
      if (what) failed.push(`${what}: ${err instanceof Error ? err.message : String(err)}`);
      return empty;
    }
  };
  // Servers refuse the last two for names they do not apply to ("Measure is a function, not a
  // method"): that is an empty answer, not a gap worth telling the reviewer about.
  const [definitions, references, implementations, hover] = await Promise.all([
    one('definition', 'textDocument/definition', at, places, []),
    one('references', 'textDocument/references', { ...at, context: { includeDeclaration: false } }, places, []),
    one(undefined, 'textDocument/implementation', at, places, []),
    one(undefined, 'textDocument/hover', at, hoverOf, undefined),
  ]);
  return { definitions, references, implementations, ...(hover ? { hover } : {}), failed };
}

/** The file a place is in, as a path on this machine; undefined for a place that is not a file (a server's built-in library). */
export function pathOf(uri: string): string | undefined {
  if (!uri.startsWith('file:')) return undefined;
  try {
    return fileURLToPath(uri);
  } catch {
    return undefined;
  }
}

/** What a place outside the repository is part of, for showing: a package, where its documentation is, a short label. */
export interface OutsidePlace {
  /** The package or module: "bufio", "github.com/jackc/pgx/v5", "react". */
  module: string;
  /** std: the language's own library; dependency: a third-party package. */
  kind: 'std' | 'dependency';
  /** A short way to write where the file is: "bufio/scan.go". */
  label: string;
  docs?: string;
}

/** Go writes capitals in module cache paths as "!" and the small letter. */
const goUnescape = (s: string) => s.replace(/!([a-z])/g, (_m, c: string) => c.toUpperCase());

/**
 * Reads what a path outside the repository belongs to from the path itself: Go's module cache and
 * standard library, node_modules, Cargo's registry, Python's site-packages. Anything else is named by
 * its folder.
 */
export function outsidePlace(uri: string, name: string, home = process.env.HOME ?? ''): OutsidePlace {
  const path = pathOf(uri);
  if (path === undefined) {
    const file = uri.slice(uri.lastIndexOf('/') + 1);
    // The TypeScript server keeps its library inside the program: bundled:///libs/lib.es5.d.ts.
    return /^lib\..*\.d\.ts$/.test(file) ? { module: "TypeScript's built-in library", kind: 'std', label: file } : { module: uri, kind: 'dependency', label: uri };
  }
  const p = path.split('\\').join('/');
  const file = p.slice(p.lastIndexOf('/') + 1);
  const dirOf = (s: string) => (s.includes('/') ? s.slice(0, s.lastIndexOf('/')) : '');
  const tilde = home && p.startsWith(`${home}/`) ? `~/${p.slice(home.length + 1)}` : p;

  if (p.endsWith('.go')) {
    const mod = p.lastIndexOf('/pkg/mod/');
    if (mod >= 0) {
      const rest = goUnescape(p.slice(mod + '/pkg/mod/'.length));
      const at = rest.indexOf('@');
      if (at > 0) {
        const modulePath = rest.slice(0, at);
        const after = rest.slice(at + 1);
        const inside = after.includes('/') ? after.slice(after.indexOf('/') + 1) : '';
        // A Go toolchain fetched as a module holds the standard library under src/.
        if (modulePath === 'golang.org/toolchain' && inside.startsWith('src/')) {
          const pkg = dirOf(inside.slice(4));
          return { module: pkg, kind: 'std', label: inside.slice(4), docs: `https://pkg.go.dev/${pkg}#${name}` };
        }
        const pkg = [modulePath, dirOf(inside)].filter(Boolean).join('/');
        return { module: pkg, kind: 'dependency', label: `${pkg}/${file}`, docs: `https://pkg.go.dev/${pkg}#${name}` };
      }
    }
    // A Go installation: …/src/bufio/scan.go. Standard packages have no dot in their first part; a
    // GOPATH checkout (…/src/github.com/…) does.
    const src = p.lastIndexOf('/src/');
    if (src >= 0) {
      const rest = p.slice(src + 5);
      if (rest.includes('/') && !rest.split('/')[0]!.includes('.')) {
        const pkg = dirOf(rest);
        return { module: pkg, kind: 'std', label: rest, docs: `https://pkg.go.dev/${pkg}#${name}` };
      }
    }
  }
  const nm = p.lastIndexOf('/node_modules/');
  if (nm >= 0) {
    const rest = p.slice(nm + '/node_modules/'.length);
    const parts = rest.split('/');
    const pkg = rest.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
    if (/^(typescript|@typescript\/[^/]+)$/.test(pkg) && /^lib\..*\.d\.ts$/.test(file)) return { module: "TypeScript's built-in library", kind: 'std', label: file };
    if (pkg === '@types/node') return { module: 'node', kind: 'std', label: rest, docs: 'https://nodejs.org/api/' };
    return { module: pkg, kind: 'dependency', label: rest, docs: `https://www.npmjs.com/package/${pkg}` };
  }
  const cargo = /\/registry\/src\/[^/]+\/(.+?)-(\d[^/]*)\/(.*)$/.exec(p);
  if (cargo) return { module: cargo[1]!, kind: 'dependency', label: `${cargo[1]}/${cargo[3]}`, docs: `https://docs.rs/${cargo[1]}/${cargo[2]}` };
  const rustStd = /\/rustlib\/src\/rust\/library\/([^/]+)\/(.*)$/.exec(p);
  if (rustStd) return { module: rustStd[1]!, kind: 'std', label: `${rustStd[1]}/${rustStd[2]}`, docs: `https://doc.rust-lang.org/${rustStd[1]}/` };
  const site = /\/(?:site|dist)-packages\/(.*)$/.exec(p);
  if (site) return { module: site[1]!.split('/')[0]!.replace(/\.pyi?$/, ''), kind: 'dependency', label: site[1]! };
  const pyStd = /\/lib\/python\d[\d.]*\/(.*)$/.exec(p);
  if (pyStd) return { module: pyStd[1]!.split('/')[0]!.replace(/\.pyi?$/, ''), kind: 'std', label: pyStd[1]! };
  return { module: dirOf(tilde) || tilde, kind: 'dependency', label: tilde };
}
