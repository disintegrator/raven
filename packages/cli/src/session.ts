// One review behind the door (front.ts): its page, the calls the page makes, and how the review is
// answered. A review has its own key; the page opens only from a link that carries it, and every call
// the page makes sends it in a header, which another site's page cannot do.
//
// Answers. A command that asks for a review (raven review) waits for the reviewer's answer: their
// comments, or approval with none. The reviewer may answer while a command waits, and the command gets
// it at once; or while none does (it timed out, or has not asked yet), and the answer waits for the
// next command that asks. Comments are marked as sent only when a command has them.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handlers, type Handlers, type ReviewEngine } from '@raven/core';
import { methods, type ChangeSetSummary, type Comment, type FocusFold, type Inquiry, type MethodName, type ShownAs } from '@raven/protocol';
import type { Described, FocusInput, InquiryInput } from './background.ts';
import { body, HttpError, pageHeaders, pageHtml, pageScript, send } from './front.ts';
import { shareFile } from './share.ts';

export interface SessionTarget {
  dir: string;
  base?: string;
  /** Why that base, for the review to say. */
  baseReason?: string;
  head?: string;
  title?: string;
  /** The name the review is saved under (see reviewIdFor). */
  reviewId?: string;
  pullRequest?: number;
}

/** How a review was answered. */
export type Answer =
  | { decision: 'commented'; markdown: string; comments: Comment[] }
  | { decision: 'approved' };

/** Takes an answer for somebody who is waiting. Resolves true once they have it, false if they have gone. */
export type Waiter = (answer: Answer) => Promise<boolean>;

export interface SessionOptions {
  target: SessionTarget;
  engine: ReviewEngine;
  /** The path the review is served under: "" for a server with one review, "/r/<id>" among several. */
  base: string;
  /**
   * How the review is answered. Left out: it is not, and nobody can wait on it (raven serve). 'once':
   * the first answer ends the review (served by the command that waits). 'many': commands come and go
   * and the review stays open between their questions (served by the background process).
   */
  answers?: 'once' | 'many';
  /** Who waits, to start a sentence: "The command that opened this review". */
  who?: string;
}

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

export class ReviewSession {
  readonly target: SessionTarget;
  /** The query that carries the key: "?t=…". */
  readonly key: string;
  /** The change as it opens, read ahead so the page and the language servers are ready; undefined if it cannot open. */
  readonly opened: Promise<ChangeSetSummary | undefined>;
  /** When the page or a command last had anything to do with it. */
  lastActive = Date.now();
  /** Answered, in a review that one answer ends: nothing more is served. */
  closed = false;

  private readonly options: SessionOptions;
  private readonly engine: ReviewEngine;
  private readonly table: Handlers;
  private readonly token = randomBytes(24).toString('base64url');
  /** Whoever waits for the answer, each with the name they gave: "An agent". */
  private readonly waiters = new Map<Waiter, string | undefined>();
  /** An answer the reviewer has given that no command has yet. */
  private ready: 'comments' | 'approval' | undefined;
  private changeSet: string | undefined;
  /** An answer is on its way: a second one, pressed at the same moment, is refused. */
  private answering = false;
  private lastWords: Promise<void> = Promise.resolve();

  constructor(options: SessionOptions) {
    this.options = options;
    this.target = options.target;
    this.engine = options.engine;
    this.table = handlers(options.engine);
    this.key = `?t=${this.token}`;
    // Read ahead: the page then opens at once, and language servers are loading before the first click.
    this.opened = this.open(undefined).then(async (summary) => {
      void this.engine.lspStatus(summary.id, true).catch(() => {});
      return summary;
    }, () => undefined);
  }

  private async open(scope: unknown): Promise<ChangeSetSummary> {
    const t = this.target;
    const summary = await this.engine.open({
      dir: t.dir,
      ...(t.base ? { base: t.base, baseReason: t.baseReason ?? 'the base given with --base' } : {}),
      head: t.head ?? (scope === 'committed' ? 'HEAD' : 'WORKTREE'),
      ...(t.reviewId ? { reviewId: t.reviewId } : {}),
    });
    this.changeSet = summary.id;
    return summary;
  }

  /** What this review holds, as the checkout stands now. */
  async describe(): Promise<Described> {
    await this.opened;
    const summary = await this.open(undefined);
    const units = new Map<string, Described['files'][number]['units']>();
    for (const s of this.engine.segments(summary.id)) {
      const list = units.get(s.path) ?? [];
      list.push({ name: s.name, kind: s.kind, ...(s.head ? { lines: s.head } : {}) });
      units.set(s.path, list);
    }
    return {
      base: summary.baseRef, head: summary.worktree ? 'the working tree' : summary.head,
      files: summary.files.map((f) => {
        const changed = f.disposition === 'skipped' || f.binary ? undefined : this.changedLines(summary.id, f.path);
        return { path: f.path, status: f.status, additions: f.additions, deletions: f.deletions, ...(f.disposition === 'skipped' ? { skipped: true as const } : {}), units: units.get(f.path) ?? [], ...changed };
      }),
      inquiries: (await this.engine.inquiries(summary.id)).map((q) => ({ id: q.id, title: q.title, author: q.author, stops: q.stops.length })),
      focus: await this.engine.focus(summary.id).then((f) => ({ folds: f.folds.filter((x) => !x.stale).length, view: f.view.shown, by: f.view.by })),
    };
  }

  /** The runs of lines a file's change adds and removes, as a fold names them. */
  private changedLines(changeSetId: string, path: string): { added: Array<[number, number]>; removed: Array<[number, number]> } | undefined {
    try {
      const view = this.engine.file(changeSetId, path);
      const whole = (text: string | undefined): Array<[number, number]> => {
        const n = text === undefined ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
        return n ? [[1, n]] : [];
      };
      // A file added or removed whole has every line changed on its one side.
      if (view.oldText === undefined) return { added: whole(view.newText), removed: [] };
      if (view.newText === undefined) return { added: [], removed: whole(view.oldText) };
      return { added: view.added, removed: view.removed };
    } catch {
      return undefined;
    }
  }

  /** Folds runs of changed lines away in this review, checked against the change as it stands now. */
  async putFocus(input: FocusInput): Promise<FocusFold[]> {
    await this.opened;
    const { id } = await this.open(undefined);
    return (await this.engine.putFocus(id, input)).folds;
  }

  /** Shows this review in a view, on every page open on it. */
  async setView(shown: ShownAs): Promise<ShownAs> {
    await this.opened;
    const { id } = await this.open(undefined);
    return (await this.engine.setFocusView(id, shown)).shown;
  }

  /** Writes a line of inquiry out in this review, checked against the checkout as it stands now. */
  async putInquiry(input: InquiryInput): Promise<Inquiry> {
    await this.opened;
    const { id } = await this.open(undefined);
    return this.engine.putInquiry(id, input);
  }

  /** Takes lines of inquiry out of this review, by id: what is left. */
  async removeInquiries(ids: readonly string[]): Promise<Inquiry[]> {
    await this.opened;
    const { id } = await this.open(undefined);
    return this.engine.removeInquiries(id, ids);
  }

  /** Puts this review's lines of inquiry in an order, by id: all of them, in it. */
  async orderInquiries(ids: readonly string[]): Promise<Inquiry[]> {
    await this.opened;
    const { id } = await this.open(undefined);
    return this.engine.orderInquiries(id, ids);
  }

  /**
   * The change as it stands now. A checkout moves on between one question and the next (comments are
   * dealt with, then the review is asked for again), so whoever asks again is told of the change as
   * it is, not as it was when the page was first opened.
   */
  current(): Promise<ChangeSetSummary | undefined> {
    return this.opened.then(() => this.open(undefined)).catch(() => undefined);
  }

  /** Is a command waiting for this review's answer right now? */
  get waiting(): boolean {
    return this.waiters.size > 0;
  }

  /** Who waits, to start a sentence on the page: the first waiter that gave a name, else what the host said. */
  private get who(): string {
    return [...this.waiters.values()].find((name) => !!name) ?? this.options.who ?? 'A command';
  }

  /**
   * A command starts waiting, under the name it gives ("An agent"). If the reviewer has answered
   * already, it gets the answer now. Returns how to stop waiting.
   */
  attach(waiter: Waiter, who?: string): () => void {
    this.waiters.set(waiter, who);
    this.lastActive = Date.now();
    if (this.ready) void this.deliver().catch(() => {});
    return () => void this.waiters.delete(waiter);
  }

  /** Settles once the page has been told that its last answer arrived, so closing does not cut that short. */
  flushed(): Promise<void> {
    return Promise.race([this.lastWords, new Promise<void>((resolve) => setTimeout(resolve, 1000).unref())]);
  }

  /**
   * Hands the answer the reviewer gave to whoever is waiting. The answer is what stands at this
   * moment: the comments not sent yet, or approval when there are none. False when nobody took it.
   */
  private async deliver(): Promise<boolean> {
    if (!this.ready || !this.waiters.size) return false;
    const read = async () => this.engine.feedback(this.changeSet ?? (await this.open(undefined)).id);
    // The change set the answer was given on may have been replaced since (a reload): open it again.
    const { markdown, comments } = await read().catch(async () => this.engine.feedback((await this.open(undefined)).id));
    let answer: Answer;
    if (comments.length) answer = { decision: 'commented', markdown, comments };
    else if (this.ready === 'approval') answer = { decision: 'approved' };
    else {
      // The comments were removed after "send" was pressed: there is nothing to hand over.
      this.ready = undefined;
      return false;
    }
    let taken = false;
    for (const waiter of [...this.waiters.keys()]) {
      if (await waiter(answer).catch(() => false)) taken = true;
      this.waiters.delete(waiter);
    }
    if (!taken) return false;
    if (answer.decision === 'commented') await this.engine.markSent(this.changeSet!, answer.comments.map((c) => c.id), 'command');
    this.ready = undefined;
    if (this.options.answers === 'once') this.closed = true;
    return true;
  }

  private async decide(kind: 'comments' | 'approval', changeSetId: string, res: ServerResponse): Promise<void> {
    if (!this.options.answers) throw new HttpError(409, 'Nobody is waiting on this review. Copy the comments as Markdown instead.');
    if (this.answering) throw new HttpError(409, 'This review is being answered already.');
    this.answering = true;
    try {
      const { comments } = await this.engine.feedback(changeSetId);
      if (kind === 'approval' && comments.length) throw new HttpError(400, 'There are comments that have not been sent. Send them, or remove them, to approve with none.');
      if (kind === 'comments' && !comments.length) throw new HttpError(400, 'There are no comments to send.');
      this.changeSet = changeSetId;
      this.ready = kind;
      // Whoever is waiting may close everything the moment they have the answer: the page must have
      // heard that it arrived first. Set before the answer is handed over, not after.
      this.lastWords = new Promise<void>((resolve) => res.once('close', () => resolve()));
      const delivered = await this.deliver();
      send(res, 200, { ...(kind === 'comments' ? { sent: comments.length } : {}), delivered, closed: this.closed });
    } finally {
      this.answering = false;
    }
  }

  /** Answers a request to this review. `path` is the path inside the review: "/", "/api/open". */
  async handle(req: IncomingMessage, res: ServerResponse, path: string, url: URL): Promise<void> {
    this.lastActive = Date.now();
    if (req.method === 'GET' && (path === '/' || path === '')) {
      if (!same(url.searchParams.get('t') ?? '', this.token)) {
        return send(res, 403, 'This page opens from the link that the raven command printed. Run the command again for the link.\n', 'text/plain');
      }
      const nonce = randomBytes(16).toString('base64');
      const config = { dir: this.target.dir, token: this.token, base: this.options.base, answers: this.options.answers ? { who: this.who } : null };
      return send(res, 200, pageHtml(await pageScript(), config, this.target.title ?? 'Raven', nonce), 'text/html', pageHeaders(nonce));
    }
    if (req.method !== 'POST' || !path.startsWith('/api/')) throw new HttpError(404, 'Not found.');
    const given = req.headers['x-raven-token'];
    if (typeof given !== 'string' || !same(given, this.token)) throw new HttpError(401, 'This call does not carry the key of this review.');
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Calls are JSON.');
    if (this.closed) throw new HttpError(410, 'This review has been answered and is closed.');
    const input = await body(req);

    if (path === '/api/open') {
      const summary = await this.open(input.scope);
      const t = this.target;
      return send(res, 200, {
        ...summary,
        title: t.title ?? `${summary.worktree ? 'Working tree' : summary.head} against ${summary.baseRef}`,
        ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}),
      });
    }
    if (path === '/api/answers') {
      if (!this.options.answers) throw new HttpError(404, 'This review is not answered to anybody.');
      return send(res, 200, { waiting: this.waiting, who: this.who, ...(this.ready ? { ready: this.ready } : {}), ...(this.options.answers === 'once' ? { closes: true } : {}) });
    }
    if (path === '/api/send') return this.decide('comments', String(input.changeSetId ?? ''), res);
    if (path === '/api/approve') return this.decide('approval', String(input.changeSetId ?? ''), res);
    if (path === '/api/share') {
      // The review as one file, for the page to save on the reader's machine.
      const t = this.target;
      const { name, html } = await shareFile(this.engine, String(input.changeSetId ?? ''), { ...(t.title ? { title: t.title } : {}), ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}) });
      return send(res, 200, { name, html });
    }
    if (path === '/api/take-back') {
      this.ready = undefined;
      return send(res, 200, {});
    }
    const name = path.replace(/^\/api\/rpc\//, '') as MethodName;
    if (!(name in methods)) throw new HttpError(404, `Unknown method ${name}.`);
    // Calls that name a folder are about this review's repository, whatever they say.
    const parsed = methods[name].input.safeParse('dir' in input ? { ...input, dir: this.target.dir } : input);
    if (!parsed.success) throw new HttpError(400, parsed.error.message);
    const call = this.table[name] as (i: unknown) => Promise<unknown>;
    return send(res, 200, await call(parsed.data));
  }
}
