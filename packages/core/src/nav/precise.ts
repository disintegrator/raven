// A language server's answers, turned into the same result a text search gives (approx.ts), so the
// review shows both the same way. What the server adds: the right definition among same-named ones,
// implementations, what the name is (hover), and the source of names defined outside the repository.
import { readFile, stat } from 'node:fs/promises';
import type { NavLoc, NavResult } from '@paseo-review/protocol';
import { outsidePlace, pathOf, type Answers, type Place } from '../lsp/ask.ts';
import { repoRelative } from '../lsp/resolve.ts';
import { languageOf } from '../triage/classify.ts';
import { declarationAround, preview, sqlcQueries, type LookupContext } from './approx.ts';

/** References returned, after ranking: the same cut as a text search. */
const MAX_REFS = 400;
const MAX_LISTED = 200;
/** A file outside the repository larger than this is named but not shown. */
const MAX_OUTSIDE_BYTES = 2 * 1024 * 1024;

export interface PreciseInput {
  repoRoot: string;
  name: string;
  from: { path: string; line: number };
  answers: Answers;
  /** What the server calls itself. */
  server: string;
  ctx: LookupContext;
  /** Is this path one of the files under review? A file in the folder that git ignores (node_modules) is not. */
  inTree(path: string): boolean;
  /** A file's text as the server read it: the text under review. */
  readText(path: string): Promise<string | undefined>;
}

const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);

/** The server's answers as a lookup result; undefined when it had nothing to say about the name. */
export async function assemblePrecise(input: PreciseInput): Promise<NavResult | undefined> {
  const { answers, ctx, from, name } = input;
  const texts = new Map<string, Promise<string[]>>();
  const linesOf = (path: string) => {
    let lines = texts.get(path);
    if (!lines) texts.set(path, (lines = input.readText(path).then((t) => (t ?? '').split('\n'), () => [])));
    return lines;
  };
  /** A place inside the repository, among the files under review; undefined for anywhere else. */
  const inside = (place: Place): { path: string; line: number } | undefined => {
    const abs = pathOf(place.uri);
    const path = abs === undefined ? undefined : repoRelative(input.repoRoot, abs);
    return path !== undefined && input.inTree(path) ? { path, line: place.line + 1 } : undefined;
  };
  const loc = async (at: { path: string; line: number }): Promise<NavLoc> => ({
    path: at.path, line: at.line,
    text: ((await linesOf(at.path))[at.line - 1] ?? '').slice(0, 300),
    changed: ctx.changed(at.path, at.line), inChange: ctx.inChange(at.path), generated: ctx.generated(at.path),
  });
  const unique = (list: Array<{ path: string; line: number }>) => {
    const seen = new Set<string>();
    return list.filter((l) => !seen.has(`${l.path}:${l.line}`) && seen.add(`${l.path}:${l.line}`));
  };

  const defsIn = unique(answers.definitions.map(inside).filter((d) => d !== undefined));
  const firstOutside = answers.definitions.find((d) => !inside(d));
  // Closer to where the lookup started ranks first, as in a text search: same file, same package, the change.
  const near = (l: { path: string }) => (l.path === from.path ? 0 : dirOf(l.path) === dirOf(from.path) ? 1 : ctx.inChange(l.path) ? 2 : 3);
  const isDef = new Set(defsIn.map((d) => `${d.path}:${d.line}`));
  const refsIn = unique(answers.references.map(inside).filter((r) => r !== undefined))
    .filter((r) => !isDef.has(`${r.path}:${r.line}`))
    .sort((a, b) => near(a) - near(b) || a.path.localeCompare(b.path) || a.line - b.line);
  const implsIn = unique(answers.implementations.map(inside).filter((i) => i !== undefined))
    .filter((i) => !isDef.has(`${i.path}:${i.line}`))
    .sort((a, b) => near(a) - near(b) || a.path.localeCompare(b.path) || a.line - b.line);
  if (!answers.definitions.length && !refsIn.length && !implsIn.length && !answers.hover) return undefined;

  let definitions = await Promise.all(defsIn.slice(0, 50).map(loc));
  const [references, implementations] = await Promise.all([
    Promise.all(refsIn.slice(0, MAX_REFS).map(loc)),
    Promise.all(implsIn.slice(0, MAX_LISTED).map(loc)),
  ]);
  // A generated sqlc method, reached directly or as what implements an interface in front of it: the
  // query it was generated from is the thing to read, and no language server follows that last step.
  const sqlc = [...definitions, ...implementations].filter((d) => /\.sql\.go$/.test(d.path)).map((d) => dirOf(d.path));
  if (languageOf(from.path) === 'go' && sqlc.length) {
    // Same-named queries can live in several packages: the one beside the generated code comes first.
    const beside = (q: NavLoc) => (sqlc.some((dir) => dir.startsWith(dirOf(q.path)) || dirOf(q.path).startsWith(dir)) ? 0 : 1);
    const queries = (await sqlcQueries(ctx, name)).sort((a, b) => beside(a) - beside(b));
    definitions = [...queries, ...definitions];
  }
  const first = definitions[0];
  // Outside the repository only when nothing inside defines it: an interface in the repository with
  // a method from a dependency lists both, and the one inside is what the reviewer can open.
  const outside = !first && firstOutside ? outsidePlace(firstOutside.uri, name) : undefined;
  const { hover } = answers;
  return {
    name, precision: 'precise', server: input.server,
    definitions, references,
    truncated: refsIn.length > MAX_REFS,
    ...(first ? { preview: await preview(ctx, first) } : {}),
    ...(outside ? { outside: { module: outside.module, kind: outside.kind, certain: true, ...(hover?.link ?? outside.docs ? { docs: (hover?.link ?? outside.docs)! } : {}) } } : {}),
    ...(outside && firstOutside ? await outsideSource(firstOutside, outside.label) : {}),
    ...(hover?.signature || hover?.doc ? { hover: { ...(hover.signature ? { signature: hover.signature } : {}), ...(hover.doc ? { doc: hover.doc } : {}) } } : {}),
    ...(implementations.length ? { implementations } : {}),
    ...(answers.failed.length ? { gaps: answers.failed } : {}),
  };
}

/** The declaration at a place outside the repository, read from the file on this machine when it is there. */
async function outsideSource(place: Place, label: string): Promise<Pick<NavResult, 'outsideSource'>> {
  const path = pathOf(place.uri);
  if (path === undefined) return {};
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_OUTSIDE_BYTES) return {};
    const text = await readFile(path, 'utf8');
    if (text.includes('\0')) return {};
    return { outsideSource: { label, line: place.line + 1, ...declarationAround(path, text, place.line + 1) } };
  } catch {
    return {};
  }
}
