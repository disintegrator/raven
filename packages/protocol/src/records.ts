// The records raven keeps on disk or hands to somebody else. Each says what it is (`format`) and
// which version of that it is, so a record can be read by a later raven, and a record from a later
// raven is refused in so many words instead of being misread.
//
//   raven.review    what a reviewer did: marks, comments, choices. A log, one event a line.
//   raven.canvas    where a reviewer is and went: the files open, the panes, the lines of inquiry.
//   raven.snapshot  a whole review in one document, to hand to somebody: the change, the review, the
//                   canvas, and what the panes showed. It opens with no repository and no server.
import { z } from 'zod';
import { ChangeSetSummary, Comment, ViewedState } from './model.ts';

/** A record written by a newer raven than this one. It is not read, and never written over. */
export class NewerFormat extends Error {
  constructor(format: string, version: number, known: number) {
    super(`This ${format} record is version ${version}, and this raven reads up to version ${known}. Update raven to open it.`);
    this.name = 'NewerFormat';
  }
}

/** The version of a record of the given format; throws NewerFormat past what this raven knows. Undefined when it is not that format. */
export function versionOf(record: unknown, format: string, known: number): number | undefined {
  if (typeof record !== 'object' || record === null) return undefined;
  const r = record as { format?: unknown; version?: unknown };
  if (r.format !== format || typeof r.version !== 'number') return undefined;
  if (r.version > known) throw new NewerFormat(format, r.version, known);
  return r.version;
}

// ------------------------------------------------------------------ the review log

export const REVIEW_LOG_FORMAT = 'raven.review';
export const REVIEW_LOG_VERSION = 1;
/** The first line of a review log. A log without it is version 0, from before logs had versions. */
export const ReviewLogHeader = z.object({ format: z.literal(REVIEW_LOG_FORMAT), version: z.number().int() });
export type ReviewLogHeader = z.infer<typeof ReviewLogHeader>;

// ------------------------------------------------------------------ the canvas

/** What a pane shows. */
export const PaneTarget = z.discriminatedUnion('kind', [
  /** A name clicked in code: where, on which side of the diff, at which column, and what was before the dot. */
  z.object({
    kind: z.literal('symbol'), name: z.string(), path: z.string(), line: z.number().int(),
    side: z.enum(['old', 'new']).optional(), col: z.number().int().nonnegative().optional(), qualifier: z.string().optional(),
  }),
  z.object({ kind: z.literal('place'), path: z.string(), line: z.number().int(), label: z.string().optional() }),
  /** The commits that shaped a declaration: lines start to end of a file at the merge base. */
  z.object({ kind: z.literal('history'), path: z.string(), start: z.number().int(), end: z.number().int(), name: z.string() }),
  /** One commit: its message, author, pull request and files. */
  z.object({ kind: z.literal('commit'), sha: z.string(), label: z.string().optional() }),
]);
export type PaneTarget = z.infer<typeof PaneTarget>;

/** A changed file open on the canvas: the root of a tree of side trips. */
export const CanvasRoot = z.object({
  path: z.string(),
  /** Width in half-views: 1 is half, 4/3 two thirds, 2 full. */
  width: z.number(),
  /** The review unit in focus in the file. */
  unit: z.string().optional(),
});
export type CanvasRoot = z.infer<typeof CanvasRoot>;

/** A side trip. Panes are listed in the order they were opened, so a pane comes after the one it was opened from. */
export const CanvasPane = z.object({
  id: z.string(),
  /** The file whose tree it belongs to. */
  root: z.string(),
  target: PaneTarget,
  /** The pane it was opened from: 'home' for the file itself, or another pane's id. */
  from: z.string(),
  width: z.number(),
  /** Which part of it was asked for: the definition, the references or the implementations. */
  section: z.enum(['definition', 'references', 'implementations']).optional(),
});
export type CanvasPane = z.infer<typeof CanvasPane>;

export const CANVAS_FORMAT = 'raven.canvas';
export const CANVAS_VERSION = 1;
export const Canvas = z.object({
  format: z.literal(CANVAS_FORMAT),
  version: z.literal(CANVAS_VERSION),
  /** Files listed as an outline of the change, or as files in their folders. */
  mode: z.enum(['outline', 'files']),
  /** The file that is "your place": one of the roots. */
  place: z.string().optional(),
  /** The pane in focus: 'home' for the place itself, or a pane's id. */
  focus: z.string(),
  roots: z.array(CanvasRoot),
  panes: z.array(CanvasPane),
});
export type Canvas = z.infer<typeof Canvas>;

export const emptyCanvas = (): Canvas => ({ format: CANVAS_FORMAT, version: CANVAS_VERSION, mode: 'outline', focus: 'home', roots: [], panes: [] });

// ------------------------------------------------------------------ the snapshot

export const SNAPSHOT_FORMAT = 'raven.snapshot';
export const SNAPSHOT_VERSION = 1;
export const Snapshot = z.object({
  format: z.literal(SNAPSHOT_FORMAT),
  version: z.literal(SNAPSHOT_VERSION),
  /** Names this snapshot: what a reader's own comments are kept under, and what a returned comment says it came with. */
  id: z.string(),
  made: z.object({
    at: z.string(),
    /** Whose review it is: the name git signs their commits with. */
    by: z.string().optional(),
    /** What made it: "raven". */
    tool: z.string(),
  }),
  title: z.string(),
  pullRequest: z.number().int().optional(),
  /** The change under review. Its folder on the author's machine is left out: only the repository's name is kept. */
  change: ChangeSetSummary,
  /** What the author did: what they had viewed, and their comments. */
  review: z.object({
    viewed: z.record(z.string(), ViewedState),
    comments: z.array(Comment),
    overrides: z.record(z.string(), z.enum(['show', 'skip'])),
  }),
  /** Where the author was and went. */
  canvas: Canvas,
  /**
   * What the review showed: the answer to each call the page makes to draw it, under captureKey of
   * the call. Both sides of every shown file, and what each pane on the canvas showed. A call that is
   * not here was not part of the review when it was shared.
   */
  captures: z.record(z.string(), z.unknown()),
});
export type Snapshot = z.infer<typeof Snapshot>;

/** Parts of a call that do not change what it asks: which open change it names, how long to wait, the folder on that machine. */
const NOT_ASKED = new Set(['changeSetId', 'wait', 'dir']);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The name an answer is kept under in a snapshot: the method, and what was asked of it. */
export function captureKey(method: string, input: unknown): string {
  const asked = typeof input === 'object' && input !== null
    ? Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([k]) => !NOT_ASKED.has(k)))
    : {};
  return `${method} ${stable(asked)}`;
}

/** The lines a place pane reads of a file that is not part of the change: some before the line, more after. */
export const placeLines = (line: number): { start: number; end: number } => ({ start: Math.max(1, line - 12), end: line + 40 });
