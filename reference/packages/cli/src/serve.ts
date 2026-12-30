// One review served by its own process: the review app in a plain browser page, talking to the
// engine over HTTP on this machine. `raven serve` runs it with nobody waiting; `raven review
// --no-background` runs it and waits for the answer, which ends it. (The background process serves
// several reviews the same way: daemon.ts.) The door and its checks are in front.ts; the review
// behind it is in session.ts.
import { ReviewEngine, type EngineOptions } from '@raven/core';
import type { ChangeSetSummary } from '@raven/protocol';
import { openFront } from './front.ts';
import { ReviewSession, type Answer, type SessionTarget } from './session.ts';

export type { Answer } from './session.ts';

export interface ServeOptions extends SessionTarget {
  port: number;
  host: string;
  /** Engine settings: where state and caches live, and the gh runner (tests keep GitHub out). */
  engine?: EngineOptions;
  /**
   * Set when whoever started the server is waiting for the review's answer (a command an agent ran).
   * The page then asks for one, and `answer` resolves with it.
   */
  waiting?: { who: string };
}

export interface Served {
  /** The page's address on this machine, with its key. */
  url: string;
  port: number;
  /** The query that carries the key: "?t=…". */
  key: string;
  /** Lets the page be reached under another address too: the name it is published under. */
  allowHost(host: string): void;
  /** The change as it opens, read ahead so the page and the language servers are ready; undefined if it cannot open. */
  opened: Promise<ChangeSetSummary | undefined>;
  /** Resolves when the reviewer answers. Never settles when nobody is waiting. Follow-ups are never given here. */
  answer: Promise<Exclude<Answer, { decision: 'asked' }>>;
  close(): Promise<void>;
}

export async function serve(opts: ServeOptions): Promise<Served> {
  const engine = new ReviewEngine(opts.engine);
  const session = new ReviewSession({ target: opts, engine, base: '', ...(opts.waiting ? { answers: 'once' as const, who: opts.waiting.who } : {}) });
  const front = await openFront({ host: opts.host, port: opts.port }, (req, res, url) => session.handle(req, res, url.pathname, url));
  let settle!: (answer: Exclude<Answer, { decision: 'asked' }>) => void;
  const answer = new Promise<Exclude<Answer, { decision: 'asked' }>>((resolve) => (settle = resolve));
  if (opts.waiting) {
    // Attached as a command that takes no follow-ups: what it is given is an answer.
    session.attach(async (given) => {
      if (given.decision === 'asked') return false;
      settle(given);
      return true;
    });
  }
  return {
    url: `http://${opts.host}:${front.port}/${session.key}`,
    port: front.port,
    key: session.key,
    allowHost: front.allowHost,
    opened: session.opened,
    answer,
    close: async () => {
      await session.opened;
      await session.flushed();
      await front.close();
      await engine.dispose();
    },
  };
}
