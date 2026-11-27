// Review state: what a reviewer has viewed, said and chosen, for one review of one repository.
// An append-only JSON Lines log under $XDG_STATE_HOME/raven, outside the worktree (nothing to
// commit by accident) and outside any host's plugin settings (removing a plugin must not lose a review).
//
// The log is a versioned record (raven.review): its first line says so. A log without that line is
// version 0, from before logs had versions; it is brought up to date the first time it is read, and
// the file as it was is kept beside it (.v0.bak). Where the reviewer was (the old "position" event)
// moved out of the log into the canvas, a record of its own beside the log (raven.canvas).
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  Canvas, CANVAS_FORMAT, CANVAS_VERSION, emptyCanvas, REVIEW_LOG_FORMAT, REVIEW_LOG_VERSION, versionOf,
  type Comment, type CommentAnchor, type ReviewState, type Segment, type ViewedState,
} from '@raven/protocol';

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
  private loaded?: Promise<void>;
  private readonly viewed = new Map<string, string>();
  private readonly comments = new Map<string, Comment>();
  private readonly overrides = new Map<string, 'show' | 'skip'>();
  private base: { ref: string; over?: string } | undefined;
  private writes: Promise<void> = Promise.resolve();
  /** Where the reviewer is and went: a record of its own, beside the log. */
  readonly canvasFile: string;

  constructor(commonDir: string, reviewId: string, root = stateRoot()) {
    const name = join(root, repoSlug(commonDir), reviewId.replace(/[^\w.-]/g, '_'));
    this.file = `${name}.jsonl`;
    this.canvasFile = `${name}.canvas.json`;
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
        this.comments.set(e.id, { id: e.id, anchor: e.anchor, body: e.body, quote: e.quote, at: e.at, sent: before?.sent ?? false, ...(author ? { author } : {}), ...(origin ? { origin } : {}) });
        break;
      }
      case 'comment.remove': this.comments.delete(e.id); break;
      case 'override': e.value ? this.overrides.set(e.path, e.value) : this.overrides.delete(e.path); break;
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
    const id = input.id ?? randomUUID();
    await this.record({ t: 'comment', at: new Date().toISOString(), id, anchor: input.anchor, body: input.body, quote: input.quote, ...(input.author ? { author: input.author } : {}) });
    return this.comments.get(id)!;
  }

  /**
   * Takes in comments that came back with a shared review, each as its author wrote it. One that is
   * here already (the same comment, by its id) is left as it is. Returns how many were new.
   */
  async takeIn(comments: Comment[], origin: string): Promise<number> {
    await this.load();
    const fresh = comments.filter((c) => !this.comments.has(c.id));
    if (fresh.length) {
      await this.record(...fresh.map((c): Event => ({
        t: 'comment', at: c.at, id: c.id, anchor: c.anchor, body: c.body, quote: c.quote, ...(c.author ? { author: c.author } : {}), origin,
      })));
    }
    return fresh.length;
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
}
