// Review state: what a reviewer has viewed, said and chosen, for one review of one repository.
// An append-only JSON Lines log under $XDG_STATE_HOME/paseo-review, outside the worktree (nothing to
// commit by accident) and outside any host's plugin settings (removing a plugin must not lose a review).
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { Comment, CommentAnchor, ReviewPosition, ReviewState, Segment, ViewedState } from '@paseo-review/protocol';

type Event =
  | { t: 'viewed'; at: string; key: string; fingerprint: string }
  | { t: 'unviewed'; at: string; key: string }
  | { t: 'comment'; at: string; id: string; anchor: CommentAnchor; body: string; quote: string }
  | { t: 'comment.remove'; at: string; id: string }
  | { t: 'override'; at: string; path: string; value: 'show' | 'skip' | null }
  | { t: 'position'; at: string; position: ReviewPosition }
  | { t: 'sent'; at: string; ids: string[]; sink: string }
  | { t: 'base'; at: string; ref: string | null; over?: string };

export function stateRoot(): string {
  return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'paseo-review');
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
  private position: ReviewPosition | undefined;
  private base: { ref: string; over?: string } | undefined;
  private writes: Promise<void> = Promise.resolve();

  constructor(commonDir: string, reviewId: string, root = stateRoot()) {
    this.file = join(root, repoSlug(commonDir), `${reviewId.replace(/[^\w.-]/g, '_')}.jsonl`);
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      if (!existsSync(this.file)) return;
      for (const line of (await readFile(this.file, 'utf8')).split('\n')) {
        if (!line.trim()) continue;
        try {
          this.apply(JSON.parse(line) as Event);
        } catch {
          // A torn last line from a crash: skip it, keep everything before.
        }
      }
    })();
    return this.loaded;
  }

  private apply(e: Event) {
    switch (e.t) {
      case 'viewed': this.viewed.set(e.key, e.fingerprint); break;
      case 'unviewed': this.viewed.delete(e.key); break;
      case 'comment': this.comments.set(e.id, { id: e.id, anchor: e.anchor, body: e.body, quote: e.quote, at: e.at, sent: this.comments.get(e.id)?.sent ?? false }); break;
      case 'comment.remove': this.comments.delete(e.id); break;
      case 'override': e.value ? this.overrides.set(e.path, e.value) : this.overrides.delete(e.path); break;
      case 'position': this.position = e.position; break;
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
      await appendFile(this.file, text);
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
      ...(this.position ? { position: this.position } : {}),
    };
  }

  async mark(segments: Segment[], viewed: boolean): Promise<void> {
    const at = new Date().toISOString();
    await this.record(...segments.map((s): Event => (viewed ? { t: 'viewed', at, key: s.key, fingerprint: s.fingerprint } : { t: 'unviewed', at, key: s.key })));
  }

  async upsertComment(input: { id?: string; anchor: CommentAnchor; body: string; quote: string }): Promise<Comment> {
    const id = input.id ?? randomUUID();
    await this.record({ t: 'comment', at: new Date().toISOString(), id, anchor: input.anchor, body: input.body, quote: input.quote });
    return this.comments.get(id)!;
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

  async setPosition(position: ReviewPosition): Promise<void> {
    await this.record({ t: 'position', at: new Date().toISOString(), position });
  }

  async markSent(ids: string[], sink: string): Promise<void> {
    await this.record({ t: 'sent', at: new Date().toISOString(), ids, sink });
  }
}
