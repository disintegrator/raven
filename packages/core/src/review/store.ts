// Review state: what a reviewer has viewed, said and chosen, for one review of one repository.
// An append-only JSON Lines log under $XDG_STATE_HOME/raven, outside the worktree (nothing to
// commit by accident) and outside any host's plugin settings (removing a plugin must not lose a review).
//
// The log is a versioned record (raven.review): its first line says so. A log without that line is
// version 0, from before logs had versions; it is brought up to date the first time it is read, and
// the file as it was is kept beside it (.v0.bak). Where the reviewer was (the old "position" event)
// moved out of the log into the canvas, a record of its own beside the log (raven.canvas).
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  Canvas, CANVAS_FORMAT, CANVAS_VERSION, emptyCanvas, Focus, FOCUS_FORMAT, FOCUS_VERSION, Notes, NOTES_FORMAT, NOTES_VERSION, REVIEW_LOG_FORMAT, REVIEW_LOG_VERSION,
  THREADS_FORMAT, THREADS_VERSION, versionOf,
  type Comment, type Inquiry, type CommentAnchor, type ReviewState, type Segment, type ViewedState,
} from '@raven/protocol';
import { replay, type ThreadEvent } from './threads.ts';

type Event =
  | { t: 'viewed'; at: string; key: string; fingerprint: string }
  | { t: 'unviewed'; at: string; key: string }
  | { t: 'comment'; at: string; id: string; anchor: CommentAnchor; body: string; quote: string; author?: string; origin?: string }
  | { t: 'comment.remove'; at: string; id: string }
  | { t: 'override'; at: string; path: string; value: 'show' | 'skip' | null }
  | { t: 'sent'; at: string; ids: string[]; sink: string }
  | { t: 'base'; at: string; ref: string | null; over?: string };

/** Where the reviewer was, as version 0 logs kept it. */
interface PositionV0 {
  mode?: 'guided' | 'classic';
  path?: string;
  key?: string;
}

const HEADER = `${JSON.stringify({ format: REVIEW_LOG_FORMAT, version: REVIEW_LOG_VERSION })}\n`;
const THREADS_HEADER = `${JSON.stringify({ format: THREADS_FORMAT, version: THREADS_VERSION })}\n`;

/** A line of a log as JSON; undefined for a torn last line from a crash, which is passed over with everything before it kept. */
const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

async function writeWhole(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(temp, text);
  await rename(temp, file);
}

export function stateRoot(): string {
  return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'raven');
}

/** A readable, collision-safe folder name for a repository: "gram-1a2b3c4d". */
export function repoSlug(commonDir: string): string {
  const name = basename(commonDir) === '.git' ? basename(dirname(commonDir)) : basename(commonDir).replace(/\.git$/, '');
  return `${name.replace(/[^\w.-]/g, '_')}-${createHash('sha256').update(commonDir).digest('hex').slice(0, 8)}`;
}

export class ReviewStore {
  readonly file: string;
  private readonly named: [commonDir: string, reviewId: string, root: string];
  private loaded?: Promise<void>;
  private readonly viewed = new Map<string, string>();
  private readonly comments = new Map<string, Comment>();
  /** Comments the reviewer removed here: one of these does not return with a share. */
  private readonly removed = new Set<string>();
  private readonly overrides = new Map<string, 'show' | 'skip'>();
  private base: { ref: string; over?: string } | undefined;
  private writes: Promise<void> = Promise.resolve();
  /** Where the reviewer is and went: a record of its own, beside the log. */
  readonly canvasFile: string;
  /** What was written to explain the change: a record of its own as well. */
  readonly notesFile: string;
  /** What an agent folded away, and the view it asked for: a record of its own too. */
  readonly focusFile: string;
  /** The reviewer's follow-ups on notes, and an agent's replies: a log of its own. */
  readonly threadsFile: string;

  constructor(commonDir: string, reviewId: string, root = stateRoot()) {
    this.named = [commonDir, reviewId, root];
    const name = join(root, repoSlug(commonDir), reviewId.replace(/[^\w.-]/g, '_'));
    this.file = `${name}.jsonl`;
    this.canvasFile = `${name}.canvas.json`;
    this.notesFile = `${name}.notes.json`;
    this.focusFile = `${name}.focus.json`;
    this.threadsFile = `${name}.threads.jsonl`;
  }

  /**
   * The events of the threads log, from the top. Read from the file each time, as the notes are: the
   * page's host and an agent's may be two processes, and each adds to it. None when there is no log
   * yet. A log from a newer raven is refused (NewerFormat), and so never written to.
   */
  async threadEvents(): Promise<ThreadEvent[]> {
    if (!existsSync(this.threadsFile)) return [];
    const lines = (await readFile(this.threadsFile, 'utf8')).split('\n').filter((l) => l.trim());
    if (!lines.length) return [];
    if (versionOf(parseLine(lines[0]!), THREADS_FORMAT, THREADS_VERSION) === undefined) {
      throw new Error(`The follow-ups of this review are kept in ${this.threadsFile}, which is not a raven.threads log. Move it away to begin again.`);
    }
    return lines.slice(1).map(parseLine).filter((e): e is ThreadEvent => typeof e === 'object' && e !== null && typeof (e as { t?: unknown }).t === 'string');
  }

  /**
   * Adds to the threads log, one change after another: `decide` is given the events as they stand
   * and says what to add (nothing, or throw, and nothing is added). Resolves with every event after
   * the change.
   */
  async changeThreads(decide: (events: readonly ThreadEvent[]) => ThreadEvent[]): Promise<ThreadEvent[]> {
    const done = this.writes.then(async () => {
      const events = await this.threadEvents();
      const added = decide(events);
      if (!added.length) return events;
      await mkdir(dirname(this.threadsFile), { recursive: true });
      const text = added.map((e) => `${JSON.stringify(e)}\n`).join('');
      // A new log starts by saying what it is. Appended, so that what another process added stays.
      await appendFile(this.threadsFile, existsSync(this.threadsFile) ? text : THREADS_HEADER + text);
      return [...events, ...added];
    });
    // A change that is refused is refused to whoever asked for it: the next one still goes through.
    this.writes = done.then(() => {}, () => {});
    return done;
  }

  /**
   * What an agent did to focus this review. Read from the file each time, as the notes are: an
   * agent's host writes it through another process. Nothing folded when nothing is kept, or what is
   * kept is not a focus; a record from a newer raven is refused, and so never written over.
   */
  async focus(): Promise<Focus> {
    const none: Focus = { format: FOCUS_FORMAT, version: FOCUS_VERSION, folds: [] };
    if (!existsSync(this.focusFile)) return none;
    let record: unknown;
    try {
      record = JSON.parse(await readFile(this.focusFile, 'utf8'));
    } catch {
      return none;
    }
    if (versionOf(record, FOCUS_FORMAT, FOCUS_VERSION) === undefined) return none;
    const parsed = Focus.safeParse(record);
    return parsed.success ? parsed.data : none;
  }

  /** Changes the focus, one change after another. */
  async changeFocus(change: (focus: Focus) => Focus): Promise<void> {
    const done = this.writes.then(async () => {
      const focus = change(await this.focus());
      await writeWhole(this.focusFile, `${JSON.stringify(focus, null, 1)}\n`);
    });
    this.writes = done.catch(() => {});
    await done;
  }

  /**
   * The lines of inquiry written out for this review. Read from the file each time: an agent's host
   * writes them through another process than the one a page asks. None when nothing is kept, or
   * what is kept is not notes; a record from a newer raven is refused, and so never written over.
   */
  async inquiries(): Promise<Inquiry[]> {
    if (!existsSync(this.notesFile)) return [];
    let record: unknown;
    try {
      record = JSON.parse(await readFile(this.notesFile, 'utf8'));
    } catch {
      return [];
    }
    if (versionOf(record, NOTES_FORMAT, NOTES_VERSION) === undefined) return [];
    const parsed = Notes.safeParse(record);
    return parsed.success ? parsed.data.inquiries : [];
  }

  /** Changes the notes, one change after another. */
  async changeInquiries(change: (inquiries: Inquiry[]) => Inquiry[]): Promise<void> {
    const done = this.writes.then(async () => {
      const inquiries = change(await this.inquiries());
      await writeWhole(this.notesFile, `${JSON.stringify({ format: NOTES_FORMAT, version: NOTES_VERSION, inquiries }, null, 1)}\n`);
    });
    // A change that is refused is refused to whoever asked for it: the next one still goes through.
    this.writes = done.catch(() => {});
    await done;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      if (!existsSync(this.file)) return;
      const lines = (await readFile(this.file, 'utf8')).split('\n').filter((l) => l.trim());
      const parse = (line: string): unknown => {
        try {
          return JSON.parse(line);
        } catch {
          return undefined; // a torn last line from a crash: passed over, everything before it kept
        }
      };
      // Throws for a log from a newer raven: it is then neither read nor written.
      const version = lines.length ? versionOf(parse(lines[0]!), REVIEW_LOG_FORMAT, REVIEW_LOG_VERSION) : undefined;
      if (version === undefined) return this.upgradeFromV0(lines.map(parse));
      for (const line of lines.slice(1)) {
        const event = parse(line);
        if (event) this.apply(event as Event);
      }
    })();
    return this.loaded;
  }

  /**
   * Brings a log from before logs had versions up to date. Its events are the same, less one: where
   * the reviewer was. That becomes the review's canvas, unless it has one already. The file as it
   * was is kept as .v0.bak.
   */
  private async upgradeFromV0(events: unknown[]): Promise<void> {
    let position: PositionV0 | undefined;
    const kept: Event[] = [];
    for (const event of events) {
      if (typeof event !== 'object' || event === null) continue;
      const e = event as { t?: string; position?: PositionV0 };
      if (e.t === 'position') position = e.position;
      else kept.push(event as Event);
    }
    for (const e of kept) this.apply(e);
    if (!existsSync(`${this.file}.v0.bak`)) await copyFile(this.file, `${this.file}.v0.bak`);
    await writeWhole(this.file, HEADER + kept.map((e) => `${JSON.stringify(e)}\n`).join(''));
    if (position?.path && !existsSync(this.canvasFile)) {
      await this.writeCanvas({
        ...emptyCanvas(), mode: position.mode === 'classic' ? 'files' : 'outline', place: position.path,
        roots: [{ path: position.path, width: 1, ...(position.key ? { unit: position.key } : {}) }],
      });
    }
  }

  /** Where the reviewer is and went. An empty canvas when none is kept yet, or what is kept cannot be read. */
  async canvas(): Promise<Canvas> {
    await this.load();
    if (!existsSync(this.canvasFile)) return emptyCanvas();
    let record: unknown;
    try {
      record = JSON.parse(await readFile(this.canvasFile, 'utf8'));
    } catch {
      return emptyCanvas();
    }
    // A canvas from a newer raven is refused (and so never written over); one that is not a canvas is not kept.
    if (versionOf(record, CANVAS_FORMAT, CANVAS_VERSION) === undefined) return emptyCanvas();
    const parsed = Canvas.safeParse(record);
    return parsed.success ? parsed.data : emptyCanvas();
  }

  async writeCanvas(canvas: Canvas): Promise<void> {
    await writeWhole(this.canvasFile, `${JSON.stringify(canvas, null, 1)}\n`);
  }

  private apply(e: Event) {
    switch (e.t) {
      case 'viewed': this.viewed.set(e.key, e.fingerprint); break;
      case 'unviewed': this.viewed.delete(e.key); break;
      case 'comment': {
        // An edit keeps who wrote the comment and where it came from.
        const before = this.comments.get(e.id);
        const author = e.author ?? before?.author;
        const origin = e.origin ?? before?.origin;
        // One taken in from a share is new to whoever the comments go to, also when it replaces an earlier wording.
        const sent = e.origin ? false : before?.sent ?? false;
        this.comments.set(e.id, { id: e.id, anchor: e.anchor, body: e.body, quote: e.quote, at: e.at, sent, ...(author ? { author } : {}), ...(origin ? { origin } : {}) });
        this.removed.delete(e.id);
        break;
      }
      case 'comment.remove':
        this.comments.delete(e.id);
        this.removed.add(e.id);
        break;
      case 'override': if (e.value) this.overrides.set(e.path, e.value); else this.overrides.delete(e.path); break;
      case 'sent': for (const id of e.ids) { const c = this.comments.get(id); if (c) c.sent = true; } break;
      case 'base': this.base = e.ref ? { ref: e.ref, ...(e.over ? { over: e.over } : {}) } : undefined; break;
    }
  }

  private async record(...events: Event[]): Promise<void> {
    await this.load();
    for (const e of events) this.apply(e);
    const text = events.map((e) => JSON.stringify(e)).join('\n') + '\n';
    this.writes = this.writes.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      // A new log starts by saying what it is.
      await appendFile(this.file, existsSync(this.file) ? text : HEADER + text);
    });
    await this.writes;
  }

  async overridesMap(): Promise<ReadonlyMap<string, 'show' | 'skip'>> {
    await this.load();
    return this.overrides;
  }

  /** Viewed state of each segment: a changed fingerprint means "changed since you viewed it". */
  async state(segments: Segment[]): Promise<ReviewState> {
    await this.load();
    const viewed: Record<string, ViewedState> = {};
    for (const s of segments) {
      const seen = this.viewed.get(s.key);
      viewed[s.key] = seen === undefined ? 'unviewed' : seen === s.fingerprint ? 'viewed' : 'changed';
    }
    return {
      viewed,
      comments: [...this.comments.values()],
      overrides: Object.fromEntries(this.overrides),
    };
  }

  async mark(segments: Segment[], viewed: boolean): Promise<void> {
    const at = new Date().toISOString();
    await this.record(...segments.map((s): Event => (viewed ? { t: 'viewed', at, key: s.key, fingerprint: s.fingerprint } : { t: 'unviewed', at, key: s.key })));
  }

  async upsertComment(input: { id?: string; anchor: CommentAnchor; body: string; quote: string; author?: string }): Promise<Comment> {
    await this.load();
    const id = input.id ?? randomUUID();
    // The name given is for a new comment. An edit keeps who wrote it: the reviewer may reword what a reader sent back.
    const author = this.comments.get(id)?.author ?? input.author;
    await this.record({ t: 'comment', at: new Date().toISOString(), id, anchor: input.anchor, body: input.body, quote: input.quote, ...(author ? { author } : {}) });
    return this.comments.get(id)!;
  }

  /**
   * Takes in comments that came with a shared review, each as its writer wrote it. The same comment
   * is known by its id:
   *   - one that is not here is added;
   *   - one that came with a share before, and that its writer has changed since, is taken as it now reads;
   *   - the reviewer's own are never changed from outside, and one the reviewer removed here stays removed.
   * What is taken in counts as not sent. Returns how many were added and how many changed.
   */
  async takeIn(comments: Comment[], origin: string): Promise<{ added: number; updated: number }> {
    await this.load();
    const events: Event[] = [];
    let added = 0;
    let updated = 0;
    for (const c of comments) {
      if (this.removed.has(c.id)) continue;
      const here = this.comments.get(c.id);
      if (!here) added++;
      else if (here.origin && Date.parse(c.at) > Date.parse(here.at) && (c.body !== here.body || c.anchor.path !== here.anchor.path || c.anchor.side !== here.anchor.side || c.anchor.line !== here.anchor.line || c.anchor.endLine !== here.anchor.endLine)) updated++;
      else continue;
      events.push({ t: 'comment', at: c.at, id: c.id, anchor: c.anchor, body: c.body, quote: c.quote, ...(c.author ? { author: c.author } : {}), origin });
    }
    if (events.length) await this.record(...events);
    return { added, updated };
  }

  async removeComment(id: string): Promise<void> {
    await this.record({ t: 'comment.remove', at: new Date().toISOString(), id });
  }

  async override(path: string, value: 'show' | 'skip' | null): Promise<void> {
    await this.record({ t: 'override', at: new Date().toISOString(), path, value });
  }

  /** The base the reviewer chose for this review, and the host's base it was chosen over. */
  async chosenBase(): Promise<{ ref: string; over?: string } | undefined> {
    await this.load();
    return this.base;
  }

  async setBase(ref: string | null, over: string | undefined): Promise<void> {
    await this.record({ t: 'base', at: new Date().toISOString(), ref, ...(over ? { over } : {}) });
  }

  async markSent(ids: string[], sink: string): Promise<void> {
    await this.record({ t: 'sent', at: new Date().toISOString(), ids, sink });
  }

  /**
   * Marks comments as sent, each only if it still reads as it was sent. Another process may have changed
   * the review since this one read it, so they are compared with the log as it is on disk. Reading it and
   * adding to it are one step here, with nothing of this process in between; another process could still
   * write in the instant between the two, as nothing locks the log. Returns the ids marked.
   */
  async markSentAs(sent: ReadonlyArray<Pick<Comment, 'id' | 'at' | 'body'>>, sink: string): Promise<string[]> {
    await this.load();
    const ids: string[] = [];
    const done = this.writes.then(() => {
      if (!existsSync(this.file)) return;
      const lines = readFileSync(this.file, 'utf8').split('\n').filter((l) => l.trim());
      // Throws for a log a newer raven has written meanwhile, which is then left alone.
      versionOf(parseLine(lines[0] ?? ''), REVIEW_LOG_FORMAT, REVIEW_LOG_VERSION);
      const disk = new ReviewStore(...this.named);
      for (const line of lines.slice(1)) {
        const event = parseLine(line);
        if (event) disk.apply(event as Event);
      }
      for (const c of sent) {
        const same = (x: Comment | undefined) => x?.at === c.at && x.body === c.body;
        // Changed here, with that still to be written: not what was sent either.
        if (!same(this.comments.get(c.id))) continue;
        const now = disk.comments.get(c.id);
        if (same(now)) ids.push(c.id);
        // Known here only as it was: from now on as the other process left it.
        else if (now) this.comments.set(c.id, now);
        else this.comments.delete(c.id);
      }
      if (!ids.length) return;
      const event: Event = { t: 'sent', at: new Date().toISOString(), ids, sink };
      appendFileSync(this.file, `${JSON.stringify(event)}\n`);
      this.apply(event);
    });
    this.writes = done.catch(() => {});
    await done;
    return ids;
  }

  /**
   * An agent has these follow-ups, which the reviewer asked by sending them to it: asked and taken in
   * one step, once it has them. Only those that still read as they were sent and have no reply yet;
   * one reworded or taken away meanwhile is left as it is. Returns the ids taken.
   */
  async handFollowups(sent: ReadonlyArray<{ id: string; body: string }>, by: string): Promise<string[]> {
    let taken: string[] = [];
    await this.changeThreads((before) => {
      const all = replay(before).flatMap((t) => t.followups);
      taken = sent.filter((s) => all.some((f) => f.id === s.id && f.body === s.body && f.state !== 'answered')).map((s) => s.id);
      const at = new Date().toISOString();
      return taken.length ? [{ t: 'asked', at, ids: taken }, { t: 'taken', at, ids: taken, by }] : [];
    });
    return taken;
  }
}
