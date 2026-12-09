// The one table of methods a host exposes. A host maps each entry to its own transport:
// JSON-RPC over stdio or WebSocket in the CLI.
import { z } from 'zod';
import {
  ChangeSetSummary, ChangeTarget, Comment, CommentAnchor, CommitDetail, Diagram, FileBlame, FileView, LineHistory, LspStatus, NavResult, PreciseAnswer,
  PullRequestInfo, ReviewState, Rule, RuleValue, Segment, Tokens,
} from './model.ts';
import { Canvas, FocusFold, Inquiry, ShownAs, Snapshot, Thread, ThreadOn } from './records.ts';

const ChangeSetRef = z.object({ changeSetId: z.string() });

export const methods = {
  'changeset.open': { input: ChangeTarget, output: ChangeSetSummary },
  'segments.list': { input: ChangeSetRef, output: z.object({ segments: z.array(Segment) }) },
  'file.get': { input: z.object({ changeSetId: z.string(), path: z.string() }), output: FileView },
  'rules.list': { input: z.object({ dir: z.string() }), output: z.object({ rules: z.array(Rule) }) },
  'rules.add': {
    input: z.object({ dir: z.string(), scope: z.enum(['mine', 'global']), pattern: z.string().min(1), value: RuleValue }),
    output: z.object({ file: z.string(), line: z.number().int() }),
  },
  'rules.remove': {
    input: z.object({ dir: z.string(), scope: z.enum(['mine', 'global']), line: z.number().int() }),
    output: z.object({ file: z.string() }),
  },
  'review.get': { input: ChangeSetRef, output: ReviewState },
  'review.mark': {
    input: z.object({ changeSetId: z.string(), keys: z.array(z.string()), viewed: z.boolean() }),
    output: ReviewState,
  },
  'review.override': {
    input: z.object({ changeSetId: z.string(), path: z.string(), value: z.enum(['show', 'skip']).nullable() }),
    output: ChangeSetSummary,
  },
  /**
   * Reviews against another base (usually one of baseOptions), or the host's again with null. Remembered per
   * review, for as long as the host suggests the same base: a pull request moved to another base drops it.
   */
  'review.setBase': {
    input: z.object({ changeSetId: z.string(), base: z.string().min(1).nullable() }),
    output: ChangeSetSummary,
  },
  /** Where the reviewer is and went: the files open, the side trips, the lines of inquiry. Kept with the review. */
  'canvas.get': { input: ChangeSetRef, output: Canvas },
  'canvas.set': { input: z.object({ changeSetId: z.string(), canvas: Canvas }), output: z.object({}) },
  /**
   * The whole review as one document to hand to somebody: the change, the review, the canvas, and what
   * the review showed (both sides of every shown file, and each pane on the canvas).
   */
  'snapshot.make': {
    input: z.object({ changeSetId: z.string(), title: z.string().optional(), pullRequest: z.number().int().optional() }),
    output: Snapshot,
  },
  /** The lines of inquiry written out for this review, each stop saying whether its lines have changed since. */
  'notes.get': { input: ChangeSetRef, output: z.object({ inquiries: z.array(Inquiry) }) },
  /**
   * Writes a line of inquiry out, or writes one again: the one of the same title is replaced. It
   * opens with its summary, in a panel of its own, so it has one. Every stop must name a file that is there and lines that it has; one that does not is refused, by name.
   */
  'notes.put': {
    input: z.object({
      changeSetId: z.string(), title: z.string().min(1).max(200),
      /** The panel that opens it, in Markdown: the answer to the question, which the stops then show. */
      summary: z.string().trim().min(1).max(12000), author: z.string().max(80).optional(),
      /** Each note shows its number: the stops are steps to read in order. */
      numbered: z.boolean().optional(),
      stops: z.array(z.object({
        path: z.string().min(1), line: z.number().int().positive().optional(), endLine: z.number().int().positive().optional(), body: z.string().min(1).max(4000),
      })).min(1).max(40),
    }),
    output: Inquiry,
  },
  /**
   * Adds one note, by whoever reviews here: to the line of inquiry named by its id, or to the one
   * of this title, which is begun when there is none.
   */
  'notes.add': {
    input: z.object({
      changeSetId: z.string(), inquiry: z.string().optional(), title: z.string().min(1).max(200).optional(),
      stop: z.object({ path: z.string().min(1), line: z.number().int().positive().optional(), endLine: z.number().int().positive().optional(), body: z.string().min(1).max(4000) }),
    }),
    output: Inquiry,
  },
  /** Removes a line of inquiry, or with `stop` one note of it. One left with no note goes with its last. */
  'notes.remove': { input: z.object({ changeSetId: z.string(), id: z.string(), stop: z.string().optional() }), output: z.object({}) },
  /**
   * The follow-ups the reviewer wrote under notes and lines of inquiry, and an agent's replies, a
   * thread for each note. A thread whose note has gone says so, and keeps what it was about.
   */
  'threads.get': { input: ChangeSetRef, output: z.object({ threads: z.array(Thread) }) },
  /**
   * Writes a follow-up under a note, or a line of inquiry's panel (`on` with no stop), by whoever
   * reviews here; or with `id` rewords one that no agent has yet. It is not asked until the
   * reviewer asks (answers, in the page's host). A thread takes one follow-up at a time: one that
   * waits for its reply is refused another.
   */
  'threads.write': {
    input: z.object({ changeSetId: z.string(), on: ThreadOn.optional(), id: z.string().optional(), body: z.string().trim().min(1).max(4000) }),
    output: Thread,
  },
  /** Takes away a follow-up that no agent has yet. */
  'threads.remove': { input: z.object({ changeSetId: z.string(), id: z.string() }), output: z.object({}) },
  /**
   * The runs an agent folded, each saying whether its lines have changed since, and the view a page
   * opens in: the one an agent asked for last, else the one the person's settings name.
   */
  'focus.get': {
    input: ChangeSetRef,
    output: z.object({
      folds: z.array(FocusFold), author: z.string().optional(), at: z.string().optional(),
      view: z.object({ shown: ShownAs, by: z.enum(['agent', 'settings']), at: z.string().optional() }),
    }),
  },
  /**
   * Folds runs of changed lines away, in place of any folded before; none takes them all away. Each
   * must be changed lines of one side of a file the review shows, with no note on them, and never
   * every changed line of its file. The first that is not is refused, by name.
   */
  'focus.put': {
    input: z.object({
      changeSetId: z.string(), author: z.string().max(80).optional(),
      folds: z.array(z.object({
        path: z.string().min(1), side: z.enum(['new', 'old']), line: z.number().int().positive(), endLine: z.number().int().positive().optional(), why: z.string().min(1).max(300),
      })).max(400),
    }),
    output: z.object({ folds: z.array(FocusFold) }),
  },
  /** Shows the review in this view, on every page open on it, until the reviewer chooses another there. */
  'focus.view': { input: z.object({ changeSetId: z.string(), shown: ShownAs }), output: z.object({ shown: ShownAs, at: z.string() }) },
  'comment.upsert': {
    input: z.object({ changeSetId: z.string(), id: z.string().optional(), anchor: CommentAnchor, body: z.string().min(1) }),
    output: Comment,
  },
  'comment.remove': { input: z.object({ changeSetId: z.string(), id: z.string() }), output: z.object({}) },
  /** Head-side text of any file in the repository, changed or not, for side-trip panes. */
  'text.read': {
    input: z.object({ changeSetId: z.string(), path: z.string(), start: z.number().int().min(1), end: z.number().int().min(1) }),
    output: z.object({ path: z.string(), start: z.number().int(), lines: z.array(z.string()), tokens: Tokens.optional(), total: z.number().int() }),
  },
  'nav.lookup': {
    input: z.object({
      changeSetId: z.string(),
      name: z.string(),
      /** Where the name was clicked: the line on one side of the diff, and the column the name starts at. */
      from: z.object({
        path: z.string(),
        line: z.number().int().optional(),
        side: z.enum(['old', 'new']).optional(),
        col: z.number().int().nonnegative().optional(),
      }).optional(),
    }),
    output: NavResult,
  },
  /**
   * The same lookup, answered by a language server. nav.lookup answers at once from a text search;
   * this replaces that answer when the server has one. The call waits up to `wait` milliseconds and
   * says pending when the server needs longer (it may be reading a large project): ask again.
   */
  'nav.precise': {
    input: z.object({
      changeSetId: z.string(),
      name: z.string(),
      from: z.object({
        path: z.string(),
        line: z.number().int().optional(),
        side: z.enum(['old', 'new']).optional(),
        col: z.number().int().nonnegative().optional(),
      }),
      wait: z.number().int().min(0).max(25_000).optional(),
    }),
    output: PreciseAnswer,
  },
  /**
   * The language servers for a change: which serve its files and how each stands. With start, the
   * servers for the change's languages are started, so the first lookup does not wait for them.
   */
  'lsp.status': { input: z.object({ changeSetId: z.string(), start: z.boolean().optional() }), output: LspStatus },
  /**
   * Allows the repository's own installed tools to be run, or stops allowing them. The answer is the
   * person's: a host calls this only when they say so. It is kept for the repository, on this
   * machine, and holds in every worktree of it.
   */
  'lsp.trust': { input: z.object({ changeSetId: z.string(), allowed: z.boolean() }), output: LspStatus },
  /** Which commit last changed each line of a changed file, at the merge base (the old side of the diff). */
  'history.blame': { input: z.object({ changeSetId: z.string(), path: z.string() }), output: FileBlame },
  /** The commits that shaped lines start to end of a file at the merge base, newest first. */
  'history.lines': {
    input: z.object({ changeSetId: z.string(), path: z.string(), start: z.number().int().positive(), end: z.number().int().positive() }),
    output: LineHistory,
  },
  'history.commit': { input: z.object({ changeSetId: z.string(), sha: z.string().regex(/^[0-9a-f]{7,64}$/) }), output: CommitDetail },
  /** A pull request's title and description, from GitHub through the gh command, cached on disk. */
  'history.pullRequest': {
    input: z.object({ changeSetId: z.string(), number: z.number().int().positive() }),
    output: z.object({ pr: PullRequestInfo.optional(), unavailable: z.string().optional() }),
  },
  /** A Mermaid diagram from Markdown in the review, drawn as an SVG (decision 0019). */
  'diagram.draw': { input: z.object({ changeSetId: z.string(), source: z.string().max(50_000) }), output: Diagram },
  'feedback.preview': {
    input: ChangeSetRef,
    output: z.object({ markdown: z.string(), comments: z.array(Comment) }),
  },
} as const;

export type MethodName = keyof typeof methods;
export type MethodInput<M extends MethodName> = z.input<(typeof methods)[M]['input']>;
export type MethodOutput<M extends MethodName> = z.output<(typeof methods)[M]['output']>;
