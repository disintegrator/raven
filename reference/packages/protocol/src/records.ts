// The records raven keeps on disk or hands to somebody else. Each says what it is (`format`) and
// which version of that it is, so a record can be read by a later raven, and a record from a later
// raven is refused in so many words instead of being misread.
//
//   raven.review    what a reviewer did: marks, comments, choices. A log, one event a line.
//   raven.canvas    where a reviewer is and went: the files open, the panes, the lines of inquiry.
//   raven.notes     what was written to explain the change: lines of inquiry, each a list of notes.
//   raven.threads   the reviewer's follow-ups on notes, and an agent's replies. A log, one event a line.
//   raven.snapshot  a whole review in one document, to hand to somebody: the change, the review, the
//                   canvas, and what the panes showed. It opens with no repository and no server.
import { z } from 'zod';
import { ChangeSetSummary, Comment, ViewedState } from './model.ts';
import { snapshotRecord } from './page.ts';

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
  /**
   * Lines of a file. A pane a walk opened says so: `inquiry` is the line of inquiry walked, and `end`
   * the last line its stops are about, so it shows them all and only their notes (decision 0020).
   */
  z.object({ kind: z.literal('place'), path: z.string(), line: z.number().int(), end: z.number().int().optional(), inquiry: z.string().optional(), label: z.string().optional() }),
  /** The commits that shaped a declaration: lines start to end of a file at the merge base. */
  z.object({ kind: z.literal('history'), path: z.string(), start: z.number().int(), end: z.number().int(), name: z.string() }),
  /** One commit: its message, author, pull request and files. */
  z.object({ kind: z.literal('commit'), sha: z.string(), label: z.string().optional() }),
  /**
   * A line of inquiry's opening panel: its question, who began it, its summary in Markdown, and its
   * stops. Found by the inquiry's id, which stays when it is written again; the title is what the
   * pane is called when the inquiry is gone. New in version 2 of the canvas.
   */
  z.object({ kind: z.literal('inquiry'), id: z.string(), title: z.string() }),
]);
export type PaneTarget = z.infer<typeof PaneTarget>;

/** A changed file open on the canvas, its diff the root of a tree of side trips. Its id is its path. */
export const FileRoot = z.object({
  path: z.string(),
  /** Width in half-views: 1 is half, 4/3 two thirds, 2 full. */
  width: z.number(),
  /** The review unit in focus in the file. */
  unit: z.string().optional(),
});
/**
 * Any other panel as the root of a tree: a line of inquiry's, for one (decision 0018). Its id begins
 * with a slash, as no path in a repository does, so it is never taken for a file's. New in version 3.
 */
export const PanelRoot = z.object({
  id: z.string().startsWith('/'),
  panel: PaneTarget,
  width: z.number(),
});
/** The first pane of a tree on the canvas: a file's diff, or any other panel. */
export const CanvasRoot = z.union([FileRoot, PanelRoot]);
export type CanvasRoot = z.infer<typeof CanvasRoot>;

/**
 * A side trip. A pane is listed after the pane it hangs from, and the trips from one pane in their
 * order: the first carries that pane's line on, each later one is a fork.
 */
export const CanvasPane = z.object({
  id: z.string(),
  /** The tree it belongs to: its root's id, which for a file is its path. */
  root: z.string(),
  target: PaneTarget,
  /** The pane it hangs from: 'home' for the tree's root, or another pane's id. The one it was opened from, or that one's own origin once it was closed. */
  from: z.string(),
  width: z.number(),
  /** Which part of it was asked for: the definition, the references or the implementations. */
  section: z.enum(['definition', 'references', 'implementations']).optional(),
});
export type CanvasPane = z.infer<typeof CanvasPane>;

export const CANVAS_FORMAT = 'raven.canvas';
/**
 * Version 2 adds a pane on a line of inquiry; version 3, a tree whose root is a panel rather than a
 * file. An earlier canvas is read as it is, and saved as version 3.
 */
export const CANVAS_VERSION = 3;
export const Canvas = z.object({
  format: z.literal(CANVAS_FORMAT),
  version: z.union([z.literal(1), z.literal(2), z.literal(CANVAS_VERSION)]),
  /** Files listed as an outline of the change, or as files in their folders. */
  mode: z.enum(['outline', 'files']),
  /** "Your place", the tree worked in: one of the roots, by its id. */
  place: z.string().optional(),
  /** The pane in focus: 'home' for the root of your place, or a pane's id. */
  focus: z.string(),
  roots: z.array(CanvasRoot),
  panes: z.array(CanvasPane),
});
export type Canvas = z.infer<typeof Canvas>;

export const emptyCanvas = (): Canvas => ({ format: CANVAS_FORMAT, version: CANVAS_VERSION, mode: 'outline', focus: 'home', roots: [], panes: [] });

// ------------------------------------------------------------------ the notes

/**
 * One stop on a line of inquiry: a note about some lines of a file as it stands (the head side), or
 * about the file as a whole when it names no line. Any file of the repository, changed or not.
 */
export const NoteStop = z.object({
  id: z.string(),
  path: z.string(),
  line: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  /** The note: plain text, with `code` in backticks. */
  body: z.string(),
  /** Who wrote this note, when it was not whoever wrote the line of inquiry it is on. */
  author: z.string().optional(),
  /** The lines the note was written about, so it can be told when they have changed since. */
  quote: z.string().optional(),
  /** Said when the notes are read, never kept: the lines no longer read as they did when the note was written. */
  stale: z.boolean().optional(),
});
export type NoteStop = z.infer<typeof NoteStop>;

/**
 * A line of inquiry somebody wrote out to explain the change: a question, an answer to it in a few
 * sentences, and the places that show it, in the order to read them. It explains; it asks for
 * nothing, and is never part of the review's answer.
 */
export const Inquiry = z.object({
  id: z.string(),
  title: z.string(),
  /**
   * About the change as a whole: what the stops add up to, in Markdown. It opens the line of
   * inquiry, in a panel of its own before the stops. A reviewer's own notes have none.
   */
  summary: z.string().optional(),
  /**
   * The stops are steps, to be read one after another: each note shows its number. Set by whoever
   * writes the whole line of inquiry, as an agent does; a reviewer's own notes go without.
   */
  numbered: z.boolean().optional(),
  /** Who wrote it: "An agent", or a name. */
  author: z.string(),
  at: z.string(),
  stops: z.array(NoteStop),
});
export type Inquiry = z.infer<typeof Inquiry>;

export const NOTES_FORMAT = 'raven.notes';
export const NOTES_VERSION = 1;
export const Notes = z.object({ format: z.literal(NOTES_FORMAT), version: z.literal(NOTES_VERSION), inquiries: z.array(Inquiry) });
export type Notes = z.infer<typeof Notes>;

// ------------------------------------------------------------------ the threads

export const THREADS_FORMAT = 'raven.threads';
export const THREADS_VERSION = 1;
/** The first line of a threads log. */
export const ThreadsLogHeader = z.object({ format: z.literal(THREADS_FORMAT), version: z.number().int() });

/**
 * What a thread hangs from: a note (a stop of a line of inquiry), or with no stop the panel a line
 * of inquiry opens with. By ids, which stay when a line of inquiry is written again and a note keeps
 * its place.
 */
export const ThreadOn = z.object({ inquiry: z.string(), stop: z.string().optional() });
export type ThreadOn = z.infer<typeof ThreadOn>;

/**
 * What a thread was begun on, as it read then: kept, so that the thread still reads when the note or
 * the line of inquiry has been written again or taken away.
 */
export const ThreadAbout = z.object({
  /** The line of inquiry's question. */
  title: z.string(),
  /** A note's place: a file, and the lines of it as it stood. */
  path: z.string().optional(),
  line: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  /** A note's words. */
  note: z.string().optional(),
  /** The lines a note is about, as they read when it was written. */
  code: z.string().optional(),
  /** The summary a line of inquiry opens with, for a thread on its panel. */
  summary: z.string().optional(),
  /** Who wrote the note, or began the line of inquiry. */
  author: z.string().optional(),
});
export type ThreadAbout = z.infer<typeof ThreadAbout>;

/**
 * How a follow-up stands. draft: written, not asked yet. asked: asked, and no agent has it yet.
 * taken: an agent has it, and has not replied. answered: it has a reply.
 */
export const FollowupState = z.enum(['draft', 'asked', 'taken', 'answered']);
export type FollowupState = z.infer<typeof FollowupState>;

/** A question or a remark the reviewer wrote under a note, for an agent, and the agent's reply to it. */
export const Followup = z.object({
  id: z.string(),
  /** Plain text, with `code` in backticks, as a note is. */
  body: z.string(),
  /** When it was written, or last reworded. */
  at: z.string(),
  author: z.string().optional(),
  state: FollowupState,
  /** When it was last asked. */
  asked: z.string().optional(),
  /** When an agent took it, and which. */
  taken: z.string().optional(),
  takenBy: z.string().optional(),
  /** The agent's reply, in Markdown. */
  reply: z.object({ body: z.string(), at: z.string(), author: z.string() }).optional(),
});
export type Followup = z.infer<typeof Followup>;

/**
 * Follow-ups under one note, or under a line of inquiry's panel, in the order they were written:
 * the reviewer asks, an agent replies, and so on, one at a time.
 */
export const Thread = z.object({
  id: z.string(),
  on: ThreadOn,
  about: ThreadAbout,
  /** When it was begun. */
  at: z.string(),
  /** Said when read, never kept: what it hangs from is no longer in the review. */
  gone: z.boolean().optional(),
  followups: z.array(Followup),
});
export type Thread = z.infer<typeof Thread>;

// ------------------------------------------------------------------ the focus

/** How a file's code is shown: its changes with what an agent folded away, its changes, or every line. */
export const ShownAs = z.enum(['focus', 'diff', 'file']);
export type ShownAs = z.infer<typeof ShownAs>;

/**
 * A run of changed lines an agent judged mechanical, folded away in the Focus view with why. Lines
 * of one side: the file as it stands (`new`), or as it was (`old`, removed lines). Never every
 * changed line of a file.
 */
export const FocusFold = z.object({
  id: z.string(),
  path: z.string(),
  side: z.enum(['new', 'old']),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().optional(),
  /** Why these lines need no reading: "the rename of `cc_delim_re`, at each call". */
  why: z.string(),
  /** The lines as they read when folded, so a fold of lines that have changed since is let go. */
  quote: z.string(),
  /** Said when read, never kept: the lines no longer read as they did, and the fold is not applied. */
  stale: z.boolean().optional(),
});
export type FocusFold = z.infer<typeof FocusFold>;

/**
 * What an agent did to focus a review: the runs it folded, and the view it asked the page to show.
 * Folds are written whole each time; the view is set apart from them, each time it is asked for.
 */
export const FOCUS_FORMAT = 'raven.focus';
export const FOCUS_VERSION = 1;
export const Focus = z.object({
  format: z.literal(FOCUS_FORMAT),
  version: z.literal(FOCUS_VERSION),
  folds: z.array(FocusFold),
  /** Who folded them, and when. */
  author: z.string().optional(),
  at: z.string().optional(),
  /** The view an agent asked for, and when: a page that sees a newer one shows it, whatever was chosen there. */
  view: z.object({ shown: ShownAs, at: z.string() }).optional(),
});
export type Focus = z.infer<typeof Focus>;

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
   * the call (capture.ts). Both sides of every shown file, and what each pane on the canvas showed. A call that is
   * not here was not part of the review when it was shared.
   */
  captures: z.record(z.string(), z.unknown()),
});
export type Snapshot = z.infer<typeof Snapshot>;

/**
 * The snapshot a file holds: a shared review's page (page.ts), or the snapshot's JSON on its own.
 * Throws with a sentence for the person when the file is neither, when it does not hold what a
 * snapshot holds, or when a newer raven than this one made it.
 */
export function readSnapshot(text: string): Snapshot {
  const record = snapshotRecord(text);
  if (versionOf(record, SNAPSHOT_FORMAT, SNAPSHOT_VERSION) === undefined) throw new Error('This file is not a shared review: it holds no snapshot.');
  const parsed = Snapshot.safeParse(record);
  if (!parsed.success) throw new Error(`This shared review cannot be read: "${parsed.error.issues[0]?.path.join('.') || 'the snapshot'}" is not what a snapshot holds there.`);
  return parsed.data;
}
