// One review behind the door (front.ts): its page, the calls the page makes, and how the review is
// answered. A review has its own key; the page opens only from a link that carries it, and every call
// the page makes sends it in a header, which another site's page cannot do.
//
// Answers. A command that asks for a review (raven review) waits for the reviewer's answer: their
// comments, or approval with none. The reviewer may answer while a command waits, and the command gets
// it at once; or while none does (it timed out, or has not asked yet), and the answer waits for the
// next command that asks. Comments are marked as sent only when a command has them.
//
// Follow-ups (decision 0026). The reviewer writes follow-ups under notes and asks them all at once.
// An agent whose tools take them (raven mcp, which says so when it opens a review or waits) is given
// them as an answer of their own, or with the review's answer: at once when it waits, else with the
// result of its next reply, else at its next wait. A command that takes no follow-ups is never given
// them. A follow-up counts as taken only when an agent has it, as comments count as sent.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handlers, type Handlers, type ReviewEngine } from '@raven/core';
import { methods, type ChangeSetSummary, type Comment, type FocusFold, type Inquiry, type MethodName, type ShownAs, type Thread } from '@raven/protocol';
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

/**
 * How a review was answered; and for whoever takes them, the follow-ups asked with it, or alone:
 * the threads they are in.
 */
export type Answer =
  | { decision: 'commented'; markdown: string; comments: Comment[]; followups?: Thread[] }
  | { decision: 'approved'; followups?: Thread[] }
  | { decision: 'asked'; followups: Thread[] };

/** The follow-ups asked in these threads, by id. */
const askedIn = (threads: readonly Thread[]) => threads.flatMap((t) => t.followups.filter((f) => f.state === 'asked').map((f) => f.id));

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
  /** Whoever waits for the answer, each with the name they gave ("An agent"), and whether they take follow-ups. */
  private readonly waiters = new Map<Waiter, { who: string | undefined; followups: boolean }>();
  /** An answer the reviewer has given that no command has yet. */
  private ready: 'comments' | 'approval' | undefined;
  private changeSet: string | undefined;
  /** An answer is on its way: a second one, pressed at the same moment, is refused. */
  private answering = false;
  private lastWords: Promise<void> = Promise.resolve();
  /** An agent that takes follow-ups has asked for this review: its page offers them. */
  private followups = false;
  /** What is handed over, one handing at a time: two at once would hand the same follow-ups twice. */
  private handing: Promise<unknown> = Promise.resolve();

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

  /** The change as the page opens it: everything since the base, or committed work only, with the review's title. */
  async openPage(scope: unknown): Promise<ChangeSetSummary & { title: string; pullRequest?: number }> {
    const summary = await this.open(scope);
    const t = this.target;
    return {
      ...summary,
      title: t.title ?? `${summary.worktree ? 'Working tree' : summary.head} against ${summary.baseRef}`,
      ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}),
    };
  }

  /** One method of the protocol, as the page calls it. */
  async rpc(name: string, input: Record<string, unknown>): Promise<unknown> {
    if (!Object.hasOwn(methods, name)) throw new HttpError(404, `Unknown method ${name}.`);
    const method = name as MethodName;
    // Calls that name a folder are about this review's repository, whatever they say.
    const parsed = methods[method].input.safeParse('dir' in input ? { ...input, dir: this.target.dir } : input);
    if (!parsed.success) throw new HttpError(400, parsed.error.message);
    return (this.table[method] as (i: unknown) => Promise<unknown>)(parsed.data);
  }

  /** The review as one file, for the page to save on the reader's machine. */
  async share(changeSetId: string): Promise<{ name: string; html: string }> {
    const t = this.target;
    const { name, html } = await shareFile(this.engine, changeSetId, { ...(t.title ? { title: t.title } : {}), ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}) });
    return { name, html };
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

  /** An agent that takes follow-ups has opened this review: from now on its page offers them. */
  offerFollowups(): void {
    this.followups = true;
  }

  /**
   * An agent's replies to follow-ups it was given. With them goes what was asked since, which the
   * agent has from then on: it is at work, and would otherwise hear of it only at its next wait.
   */
  async reply(replies: ReadonlyArray<{ id: string; body: string }>, by: string): Promise<{ replied: Thread[]; asked: Thread[] }> {
    await this.opened;
    this.followups = true;
    const replied = await this.engine.replyFollowups(await this.anyChangeSet(), replies, by);
    const asked = await this.inTurn(async () => {
      const id = await this.anyChangeSet();
      const threads = await this.engine.askedThreads(id);
      await this.engine.takeFollowups(id, askedIn(threads), by);
      return threads;
    });
    return { replied, asked };
  }

  /** A change set of this review the engine has open: any will do for what is kept with the review. */
  private async anyChangeSet(): Promise<string> {
    if (this.changeSet) {
      try {
        this.engine.summary(this.changeSet);
        return this.changeSet;
      } catch {
        // Replaced since (a rule changed what the review takes in): opened again below.
      }
    }
    return (await this.open(undefined)).id;
  }

  /**
   * A change set of the review these follow-ups are in. That is any of this one's, but on a detached
   * head: there all of the work and committed work only are kept as two reviews, so both are looked in.
   */
  async changeSetWith(followups: readonly string[]): Promise<string> {
    if (!this.target.reviewId) {
      for (const scope of ['all', 'committed']) {
        const { id } = await this.open(scope);
        if ((await this.engine.threads(id)).some((t) => t.followups.some((f) => followups.includes(f.id)))) return id;
      }
    }
    return this.anyChangeSet();
  }

  /** Runs one handing over after the one before it. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.handing.then(work);
    this.handing = next.catch(() => {});
    return next;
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
    return [...this.waiters.values()].find((w) => !!w.who)?.who ?? this.options.who ?? 'A command';
  }

  /**
   * A command starts waiting, under the name it gives ("An agent"), taking follow-ups or not. If the
   * reviewer has answered already, or asked follow-ups it takes, it gets them now. Returns how to
   * stop waiting.
   */
  attach(waiter: Waiter, who?: string, followups = false): () => void {
    this.waiters.set(waiter, { who, followups });
    this.lastActive = Date.now();
    if (followups) this.followups = true;
    if (this.ready || followups) void this.deliver().catch(() => {});
    return () => void this.waiters.delete(waiter);
  }

  /** Settles once the page has been told that its last answer arrived, so closing does not cut that short. */
  flushed(): Promise<void> {
    return Promise.race([this.lastWords, new Promise<void>((resolve) => setTimeout(resolve, 1000).unref())]);
  }

  /**
   * Hands what the reviewer gave to whoever is waiting: the answer as it stands at this moment (the
   * comments not sent yet, or approval when there are none), and to whoever takes them, the
   * follow-ups asked and not yet taken, with the answer or alone. A waiter given nothing waits on.
   * Says whether the answer was taken, and how many follow-ups were.
   */
  private deliver(): Promise<{ answer: boolean; followups: number }> {
    return this.inTurn(() => this.handOver());
  }

  private async handOver(): Promise<{ answer: boolean; followups: number }> {
    const none = { answer: false, followups: 0 };
    if (!this.waiters.size) return none;
    const takers = [...this.waiters.values()].some((w) => w.followups);
    const asked = takers ? await this.engine.askedThreads(await this.anyChangeSet()) : [];
    let answer: Answer | undefined;
    if (this.ready) {
      const read = async () => this.engine.feedback(this.changeSet ?? (await this.open(undefined)).id);
      // The change set the answer was given on may have been replaced since (a reload): open it again.
      const { markdown, comments } = await read().catch(async () => this.engine.feedback((await this.open(undefined)).id));
      if (comments.length) answer = { decision: 'commented', markdown, comments };
      else if (this.ready === 'approval') answer = { decision: 'approved' };
      // The comments were removed after "send" was pressed: there is nothing to hand over.
      else this.ready = undefined;
    }
    if (!answer && !asked.length) return none;
    let taken = false;
    let takenBy: string | undefined;
    for (const [waiter, w] of [...this.waiters]) {
      const theirs = w.followups && asked.length ? asked : undefined;
      // Follow-ups alone are for an agent that takes them: anybody else waits on for the answer.
      if (!answer && !theirs) continue;
      const offer: Answer = answer ? { ...answer, ...(theirs ? { followups: theirs } : {}) } : { decision: 'asked', followups: theirs! };
      const got = await waiter(offer).catch(() => false);
      this.waiters.delete(waiter);
      if (got && answer) taken = true;
      if (got && theirs) takenBy ??= w.who ?? 'An agent';
    }
    const ids = takenBy ? askedIn(asked) : [];
    if (takenBy) await this.engine.takeFollowups(await this.anyChangeSet(), ids, takenBy);
    if (!taken || !answer) return { answer: false, followups: ids.length };
    if (answer.decision === 'commented') await this.engine.kept(this.changeSet!).markSentAs(answer.comments, 'command');
    this.ready = undefined;
    if (this.options.answers === 'once') this.closed = true;
    return { answer: true, followups: ids.length };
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
      const delivered = (await this.deliver()).answer;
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

    if (path === '/api/open') return send(res, 200, await this.openPage(input.scope));
    if (path === '/api/answers') {
      if (!this.options.answers) throw new HttpError(404, 'This review is not answered to anybody.');
      return send(res, 200, {
        waiting: this.waiting, who: this.who,
        ...(this.ready ? { ready: this.ready } : {}),
        ...(this.options.answers === 'once' ? { closes: true } : {}),
        ...(this.followups ? { followups: true } : {}),
      });
    }
    if (path === '/api/send') return this.decide('comments', String(input.changeSetId ?? ''), res);
    if (path === '/api/approve') return this.decide('approval', String(input.changeSetId ?? ''), res);
    if (path === '/api/ask') {
      // The follow-ups written and not yet asked, or with ids those, asked again: handed at once to an agent that waits.
      if (!this.followups) throw new HttpError(409, 'No agent that takes follow-ups has this review.');
      const ids = Array.isArray(input.ids) ? input.ids.map(String) : undefined;
      const asked = await this.engine.askFollowups(String(input.changeSetId ?? ''), ids);
      const { followups } = asked.length ? await this.deliver() : { followups: 0 };
      return send(res, 200, { asked: asked.length, delivered: followups > 0 });
    }
    if (path === '/api/share') return send(res, 200, await this.share(String(input.changeSetId ?? '')));
    if (path === '/api/take-back') {
      this.ready = undefined;
      return send(res, 200, {});
    }
    return send(res, 200, await this.rpc(path.replace(/^\/api\/rpc\//, ''), input));
  }
}
