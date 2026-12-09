// Asking the background process (daemon.ts) for a review on behalf of an agent's host: where a
// review's page is, and what its answer is. What `raven mcp` builds on (mcp.ts for a call that
// waits, tasks.ts for a wait that runs as a task). The command line asks the same process in its
// own way (review.ts), since it also has things to print while it waits.
import { connect, ensure, hear, say, type Event, type FocusInput, type InquiryInput, type Request } from './background.ts';
import type { ShownAs } from '@raven/protocol';

/** One question about a review that is open already, and its one answer. */
async function once<K extends Event['event']>(request: Request, kind: K, env: Record<string, string | undefined>): Promise<Extract<Event, { event: K }>> {
  const socket = await connect(env);
  if (!socket) throw new Error(GONE);
  try {
    return await new Promise((resolve, reject) => {
      hear<Event>(socket, (message) => {
        if (message === undefined) return reject(new Error(ENDED));
        if (message.event === 'error') return reject(new Error(message.message.startsWith('That review is not open any more') ? GONE : message.message));
        if (message.event === kind) resolve(message as Extract<Event, { event: K }>);
      });
      say(socket, request);
    });
  } finally {
    socket.destroy();
  }
}
/** What an open review holds. */
export const describe = (id: string, env: Record<string, string | undefined>) => once({ op: 'describe', id }, 'described', env);

/** A review's page, as the background process describes it. */
export type Page = Extract<Event, { event: 'session' }>;
/** A reviewer's answer: their comments, or approval with none; and follow-ups they asked, with either or alone. */
export type Answer = Extract<Event, { event: 'answer' }>;

/** Who waits, as the page says it: "An agent is waiting for your answer". */
export const WHO = 'An agent';
/** A wait of no time at all still gives an answer that is ready the time to arrive. */
export const GRACE_MS = 500;
export const GONE = 'That review is not open any more: the background process has ended or closed it since. Call open_review again; the reviewer\'s marks and comments are kept.';
export const ENDED = 'The background process ended before the review was answered. Call open_review again; the reviewer\'s marks and comments are kept.';

/** Where the page of a checkout's review is. Starts the background process when it is not running; waits for nothing. */
export async function pageFor(request: Extract<Request, { op: 'review' }>, env: Record<string, string | undefined>): Promise<{ page: Page; older: boolean }> {
  const { socket, older } = await ensure(env);
  try {
    return await new Promise((resolve, reject) => {
      hear<Event>(socket, (message) => {
        if (message === undefined) return reject(new Error('The background process ended before it said where the review is. Call open_review again.'));
        if (message.event === 'error') return reject(new Error(message.message));
        if (message.event === 'session') resolve({ page: message, older });
      });
      say(socket, request);
    });
  } finally {
    socket.destroy();
  }
}

/** Writes a line of inquiry out in an open review. Says where the review's page is, for whoever reads it. */
export const inquire = (id: string, inquiry: InquiryInput, env: Record<string, string | undefined>) => once({ op: 'inquiry', id, inquiry }, 'inquiry', env);

/** Takes lines of inquiry out of an open review, by id. Says what is left. */
export const removeInquiries = (id: string, ids: string[], env: Record<string, string | undefined>) => once({ op: 'inquiries', id, remove: ids }, 'inquiries', env);

/** Puts an open review's lines of inquiry in an order, by id. Says them all, in it. */
export const orderInquiries = (id: string, ids: string[], env: Record<string, string | undefined>) => once({ op: 'inquiries', id, order: ids }, 'inquiries', env);

/** Folds runs of changed lines away in an open review. */
export const focusOn = (id: string, focus: FocusInput, env: Record<string, string | undefined>) => once({ op: 'focus', id, focus }, 'focused', env);

/** Shows an open review in a view, on every page open on it. */
export const showAs = (id: string, shown: ShownAs, env: Record<string, string | undefined>) => once({ op: 'view', id, shown }, 'shown', env);

/**
 * An agent's replies to follow-ups in an open review. Says the threads replied in, and the follow-ups
 * asked meanwhile, which the agent has from then on.
 */
export const replyTo = (id: string, replies: Array<{ id: string; body: string }>, env: Record<string, string | undefined>) => once({ op: 'reply', id, replies, who: WHO }, 'replied', env);

export interface Waiting {
  /** How long to wait, in milliseconds. */
  ms: number;
  /** Aborted when the caller stops waiting: it cancelled the call, or went away. */
  signal?: AbortSignal;
  env: Record<string, string | undefined>;
  /** How often `tick` is called, in milliseconds. */
  tickMs?: number;
  /** Called every tickMs while waiting, with the seconds waited so far. */
  tick?: (seconds: number, page: Page) => void;
}

/**
 * Waits on an open review until it is answered, the time runs out, or the caller stops waiting. With
 * no answer, nothing is lost: the connection ends, the background process knows nobody waits, and an
 * answer given later is kept for the next call.
 */
export async function answerOf(id: string, how: Waiting): Promise<{ page?: Page; answer?: Answer }> {
  const socket = await connect(how.env);
  if (!socket) throw new Error(GONE);
  let timer: NodeJS.Timeout | undefined;
  let ticker: NodeJS.Timeout | undefined;
  let stop = () => {};
  try {
    return await new Promise((resolve, reject) => {
      let page: Page | undefined;
      const started = Date.now();
      stop = () => resolve(page ? { page } : {});
      if (how.signal?.aborted) return stop();
      how.signal?.addEventListener('abort', stop, { once: true });
      hear<Event>(socket, (message) => {
        if (message === undefined) return reject(new Error(page ? ENDED : GONE));
        // Before the review is there, the one thing that can be wrong is that it is not: said in the words of the tools.
        if (message.event === 'error') return reject(new Error(page ? message.message : GONE));
        if (message.event === 'session') {
          page = message;
          timer = setTimeout(stop, Math.max(how.ms, GRACE_MS));
          const { tick } = how;
          if (tick) ticker = setInterval(() => tick(Math.round((Date.now() - started) / 1000), message), how.tickMs ?? 15_000);
          return;
        }
        if (message.event === 'answer') {
          // Only now are the comments marked as sent: this side has them, and hands them on.
          say(socket, { op: 'ack' });
          resolve({ ...(page ? { page } : {}), answer: message });
        }
      });
      say(socket, { op: 'wait', id, who: WHO, followups: true });
    });
  } finally {
    clearTimeout(timer);
    clearInterval(ticker);
    how.signal?.removeEventListener('abort', stop);
    // Ended after what was written to it has gone out (the word that the answer arrived).
    socket.end();
  }
}
