import { createHash } from 'node:crypto';
import type { LineRange, Segment } from '@paseo-review/protocol';
import { lineCountOf, outline, partition, type Part } from '../syntax/outline.ts';

export interface SegmentInput {
  path: string;
  language?: string;
  /** Changed head lines and removed base lines, as inclusive ranges. */
  added: LineRange[];
  removed: LineRange[];
  /** Head-side text; undefined for deleted, binary or very large files. */
  headText?: string;
  /** Base-side text; undefined for added, binary or very large files. */
  baseText?: string;
}

/** Hash of a declaration's text, ignoring trailing whitespace and trailing blank lines. */
export function fingerprint(lines: string[]): string {
  const normalized = lines.map((l) => l.replace(/\s+$/, ''));
  while (normalized.length && normalized.at(-1) === '') normalized.pop();
  return createHash('sha256').update(normalized.join('\n')).digest('hex').slice(0, 16);
}

/** Gives every part a key; a repeated name gets ~2, ~3 in file order. */
function keyed(path: string, parts: Part[] | undefined) {
  const seen = new Map<string, number>();
  return (parts ?? []).map((part) => {
    const n = (seen.get(part.name) ?? 0) + 1;
    seen.set(part.name, n);
    return { part, key: `${path}#${part.name}${n > 1 ? `~${n}` : ''}` };
  });
}

/** Splits a line range across a partition: [part index, sub-range] pairs. */
function split(range: LineRange, parts: Part[]): Array<[number, LineRange]> {
  const out: Array<[number, LineRange]> = [];
  parts.forEach((p, i) => {
    const a = Math.max(range[0], p.start);
    const b = Math.min(range[1], p.end);
    if (a <= b) out.push([i, [a, b]]);
  });
  return out;
}

const size = (ranges: LineRange[]) => ranges.reduce((n, [a, b]) => n + b - a + 1, 0);

/**
 * Cuts one file's change into segments: one per changed declaration. Changed head lines map to head
 * declarations, removed base lines to base declarations, and the two meet on the key. A file without an
 * outline is one segment, keyed path#~file.
 */
export function buildSegments(input: SegmentInput): Segment[] {
  const { path, added, removed } = input;
  const headLines = input.headText?.split('\n');
  const baseLines = input.baseText?.split('\n');
  const headParts = input.headText === undefined ? undefined : partition(outline(input.language, input.headText), lineCountOf(input.headText));
  const baseParts = input.baseText === undefined ? undefined : partition(outline(input.language, input.baseText), lineCountOf(input.baseText));

  const whole = (headParts === undefined && input.headText !== undefined) || (baseParts === undefined && input.baseText !== undefined) || (!headParts && !baseParts);
  if (whole) {
    const head = input.headText === undefined ? undefined : ([1, Math.max(1, lineCountOf(input.headText))] as LineRange);
    return [{
      key: `${path}#~file`, path, name: '~file', kind: 'file',
      fingerprint: headLines ? fingerprint(headLines) : `-${baseLines ? fingerprint(baseLines) : 'binary'}`,
      ...(head ? { head } : {}),
      ...(input.baseText !== undefined ? { base: [1, Math.max(1, lineCountOf(input.baseText))] as LineRange } : {}),
      added, removed, additions: size(added), deletions: size(removed),
    }];
  }

  const heads = keyed(path, headParts);
  const bases = keyed(path, baseParts);
  const headByKey = new Map(heads.map((h) => [h.key, h.part]));
  const baseByKey = new Map(bases.map((b) => [b.key, b.part]));
  const segments = new Map<string, Segment>();
  const segment = (key: string): Segment => {
    let s = segments.get(key);
    if (!s) {
      const h = headByKey.get(key);
      const b = baseByKey.get(key);
      const decl = (h ?? b)!;
      s = {
        key, path, name: decl.name, kind: decl.kind,
        fingerprint: h && headLines ? fingerprint(headLines.slice(h.start - 1, h.end)) : `-${b && baseLines ? fingerprint(baseLines.slice(b.start - 1, b.end)) : ''}`,
        ...(h ? { head: [h.start, h.end] as LineRange } : {}),
        ...(b ? { base: [b.start, b.end] as LineRange } : {}),
        added: [], removed: [], additions: 0, deletions: 0,
      };
      segments.set(key, s);
    }
    return s;
  };
  for (const range of added) for (const [i, sub] of split(range, headParts!)) segment(heads[i]!.key).added.push(sub);
  if (baseParts) for (const range of removed) for (const [i, sub] of split(range, baseParts)) segment(bases[i]!.key).removed.push(sub);

  // Head order first; deleted declarations sit where they were in the base.
  const position = (s: Segment) => s.head?.[0] ?? s.added[0]?.[0] ?? s.base?.[0] ?? 0;
  const ordered = foldBlankOnly([...segments.values()].sort((a, b) => position(a) - position(b)), headLines, baseLines);
  for (const s of ordered) {
    s.additions = size(s.added);
    s.deletions = size(s.removed);
  }
  return ordered;
}

const blank = (lines: string[] | undefined, ranges: LineRange[]) =>
  ranges.every(([a, b]) => (lines ?? []).slice(a - 1, b).every((l) => l.trim() === ''));

/**
 * A blank line between declarations belongs to whichever side git put it on. Left alone, appending a
 * function would also mark the function above it as changed, by one blank line. A segment whose only
 * changes are blank lines is folded into the next segment with real changes (or the previous one).
 */
function foldBlankOnly(segments: Segment[], headLines?: string[], baseLines?: string[]): Segment[] {
  const real = (s: Segment) => !(blank(headLines, s.added) && blank(baseLines, s.removed));
  if (segments.every(real) || !segments.some(real)) return segments;
  const kept = segments.filter(real);
  segments.forEach((s, i) => {
    if (real(s)) return;
    const into = segments.slice(i + 1).find(real) ?? segments.slice(0, i).reverse().find(real)!;
    into.added = [...into.added, ...s.added].sort((a, b) => a[0] - b[0]);
    into.removed = [...into.removed, ...s.removed].sort((a, b) => a[0] - b[0]);
  });
  return kept;
}
