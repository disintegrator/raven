// `raven review`: opens the review in a browser and waits. When the reviewer answers, the answer is
// printed and the command ends. This is how an agent, or a script, asks a person for a review: it
// runs the command, and what it reads back is what the person said.
//
// The page is served by the background process (daemon.ts), which the command starts when needed and
// which goes on after it: a command that is ended comes back to the same page, and to an answer
// given meanwhile. With --no-background the command serves the page itself, and the page ends with it.
//
// What the command says while it waits (where the page is) goes to standard error, so standard
// output carries the answer and nothing else.
import { resolve as resolvePath } from 'node:path';
import { loadSettings, targetFor, type EngineOptions } from '@raven/core';
import type { ChangeSetSummary, Comment } from '@raven/protocol';
import { ensure, hear, say, type Event } from './background.ts';
import { openInBrowser } from './open.ts';
import { publishOnTailnet, type Published, type PublishOptions } from './publish.ts';
import { serve, type Answer } from './serve.ts';

export interface ReviewOptions {
  dir: string;
  base?: string;
  head?: string;
  title?: string;
  /** The port on this machine; any free one when left out. */
  port?: number;
  /** Print one JSON record instead of text. */
  json?: boolean;
  /** Publish the page over the tailnet; the settings decide when left out. */
  tailscale?: boolean;
  /** Open a browser here; when left out, one is opened if this machine has one and the page is not published. */
  open?: boolean;
  /** Give up after this many minutes without an answer. */
  waitMinutes?: number;
  /** False to not ask GitHub for the branch's pull request. */
  pullRequests?: boolean;
  /** False to serve the page from this command, with no background process: the page then ends with the command. */
  background?: boolean;
  /** The environment the background process is found and started in. */
  env?: Record<string, string | undefined>;
  /** For tests: the engine's settings, and how tailscale is found. */
  engine?: EngineOptions;
  publish?: PublishOptions;
}

export interface ReviewIo {
  out(text: string): void;
  err(text: string): void;
  /** Resolves when the command is told to stop (Ctrl+C, or its caller ending it). */
  stopped: Promise<void>;
}

/** The exit code when the review ended with no answer. */
export const NO_ANSWER = 3;
const WHO = 'The command that opened this review';
const fmt = (n: number) => n.toLocaleString('en-US');

function processIo(): ReviewIo {
  return {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
    stopped: new Promise<void>((resolve) => {
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => resolve());
    }),
  };
}

const brief = (c: Comment) => ({
  path: c.anchor.path, line: c.anchor.line, ...(c.anchor.endLine ? { endLine: c.anchor.endLine } : {}), side: c.anchor.side, body: c.body, quote: c.quote,
});

interface Outcome {
  decision: 'commented' | 'approved' | 'none';
  message: string;
  comments: ReturnType<typeof brief>[];
}

/** Prints the answer: the one thing that goes to standard output. */
function print(io: ReviewIo, json: boolean | undefined, record: Outcome, review: object): number {
  if (json) io.out(`${JSON.stringify({ ...record, review }, null, 2)}\n`);
  else io.out(`${record.message}\n`);
  return record.decision === 'none' ? NO_ANSWER : 0;
}

export function review(opts: ReviewOptions, io: ReviewIo = processIo()): Promise<number> {
  return opts.background === false ? reviewAlone(opts, io) : reviewInBackground(opts, io);
}

/** The review is served by the background process; this command asks it for the page and waits for the answer. */
async function reviewInBackground(opts: ReviewOptions, io: ReviewIo): Promise<number> {
  const { socket, older } = await ensure(opts.env);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<number>((settle) => {
      // One outcome: whatever comes after it (the connection closing, a late timer) is not another.
      let settled = false;
      const resolve = (outcome: () => number) => {
        if (settled) return;
        settled = true;
        settle(outcome());
      };
      let page: Extract<Event, { event: 'session' }> | undefined;
      const about = () => ({
        title: page?.title ?? '', ...(page?.pullRequest ? { pullRequest: page.pullRequest } : {}),
        ...(page?.summary ? { base: page.summary.base, head: page.summary.head, files: page.summary.files, additions: page.summary.additions, deletions: page.summary.deletions } : {}),
        url: page?.tailnet ?? page?.url,
      });
      const unanswered = (why: string) => resolve(() => print(io, opts.json, {
        decision: 'none', comments: [],
        message: `${why} The page stays open${page ? ` at ${page.tailnet ?? page.url}` : ''}: run the command again to wait for its answer.`,
      }, about()));
      hear<Event>(socket, (message) => {
        if (message === undefined) return resolve(() => print(io, opts.json, { decision: 'none', comments: [], message: 'The background process ended before the review was answered. Run the command again to ask again: the reviewer\'s marks and comments are kept.' }, about()));
        if (message.event === 'error') {
          return resolve(() => {
            io.err(`raven: ${message.message}\n`);
            return 1;
          });
        }
        if (message.event === 'session') {
          if (settled) return;
          page = message;
          const s = message.summary;
          const what = s ? `${fmt(s.files)} file${s.files === 1 ? '' : 's'}, +${fmt(s.additions)} -${fmt(s.deletions)} against ${s.base}` : 'the change could not be read ahead; the page will say why';
          io.err(`raven: review of "${message.title}" (${what})\n`);
          if (message.existing) io.err('  This review was open already: the same page as before.\n');
          if (message.tailnet) io.err(`  ${message.tailnet}\n    on your tailnet\n`);
          io.err(`  ${message.url}\n    on this machine\n`);
          for (const note of message.notes) io.err(`  ${note}\n`);
          if (older) io.err('  The background process runs older code than this command, and has reviews open. "raven background stop" ends it; the next review starts the new code.\n');
          // A page that was open already is where the reviewer is: no second tab is opened on them.
          const opening = !message.existing && (opts.open ?? !message.tailnet) && openInBrowser(message.tailnet ?? message.url);
          io.err(`Waiting for an answer in the browser${opening ? ', which is opening' : ''}. Ctrl+C stops waiting; the page stays open.\n`);
          return;
        }
        // Follow-ups go only to whoever said it takes them, as an agent's tools do: never to this command.
        if (message.event === 'answer' && message.decision !== 'asked') {
          const record: Outcome = message.decision === 'approved'
            ? { decision: 'approved', message: 'The reviewer approved this change with no comments.', comments: [] }
            : { decision: 'commented', message: message.markdown.trimEnd(), comments: message.comments.map(brief) };
          return resolve(() => {
            const code = print(io, opts.json, record, about());
            // Only now are the comments marked as sent: this command has them.
            say(socket, { op: 'ack' });
            return code;
          });
        }
      });
      if (opts.waitMinutes) timer = setTimeout(() => unanswered(`Nobody answered the review within ${opts.waitMinutes} minute${opts.waitMinutes === 1 ? '' : 's'}.`), opts.waitMinutes * 60_000);
      void io.stopped.then(() => unanswered('The command stopped waiting before the review was answered.'));
      say(socket, {
        op: 'review', dir: resolvePath(opts.dir),
        ...(opts.base ? { base: opts.base } : {}), ...(opts.head ? { head: opts.head } : {}), ...(opts.title ? { title: opts.title } : {}),
        ...(opts.pullRequests === false ? { pullRequests: false } : {}),
        ...(opts.tailscale !== undefined ? { tailscale: opts.tailscale } : {}),
      });
    });
  } finally {
    clearTimeout(timer);
    // Ended after what was written to it has gone out (the word that the answer arrived).
    socket.end();
  }
}

/** The review is served by this command, and ends with it. */
async function reviewAlone(opts: ReviewOptions, io: ReviewIo): Promise<number> {
  const settings = opts.engine?.settings ?? (await loadSettings());
  const target = await targetFor(opts.dir, {
    ...(opts.base ? { base: opts.base, baseReason: 'the base given with --base' } : {}),
    ...(opts.pullRequests === false ? { pullRequests: false } : {}),
    ...(opts.engine?.gh ? { gh: opts.engine.gh } : {}),
  });
  const title = opts.title ?? target.title;
  const served = await serve({
    ...target, title,
    ...(opts.head ? { head: opts.head } : {}),
    port: opts.port ?? 0, host: '127.0.0.1',
    ...(opts.engine ? { engine: opts.engine } : {}),
    waiting: { who: WHO },
  });
  let published: Published | undefined;
  let unpublished: string | undefined;
  if (opts.tailscale ?? settings.web.tailscale) {
    try {
      published = await publishOnTailnet(served.port, opts.publish);
      served.allowHost(published.host);
    } catch (err) {
      unpublished = err instanceof Error ? err.message : String(err);
    }
  }
  try {
    const summary: ChangeSetSummary | undefined = await served.opened;
    const what = summary ? `${fmt(summary.total.files)} file${summary.total.files === 1 ? '' : 's'}, +${fmt(summary.total.additions)} -${fmt(summary.total.deletions)} against ${summary.baseRef}` : 'the change could not be read ahead; the page will say why';
    io.err(`raven: review of "${title}" (${what})\n`);
    if (published) io.err(`  ${published.origin}/${served.key}\n    on your tailnet\n`);
    io.err(`  ${served.url}\n    on this machine\n`);
    if (unpublished) io.err(`  ${unpublished}\n`);
    const opening = (opts.open ?? !published) && openInBrowser(published ? `${published.origin}/${served.key}` : served.url);
    io.err(`Waiting for an answer in the browser${opening ? ', which is opening' : ''}. Ctrl+C ends the review without one.\n`);

    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      if (opts.waitMinutes) timer = setTimeout(() => resolve('late'), opts.waitMinutes * 60_000);
    });
    const result: Answer | 'late' | 'stopped' = await Promise.race([served.answer, late, io.stopped.then(() => 'stopped' as const)]);
    clearTimeout(timer);

    const kept = "Run the command again to ask again: the reviewer's marks and comments are kept.";
    const record = result === 'late' ? { decision: 'none' as const, message: `Nobody answered the review within ${opts.waitMinutes} minute${opts.waitMinutes === 1 ? '' : 's'}. ${kept}`, comments: [] }
      : result === 'stopped' ? { decision: 'none' as const, message: `The review was stopped before it was answered. ${kept}`, comments: [] }
        : result.decision === 'approved' ? { decision: 'approved' as const, message: 'The reviewer approved this change with no comments.', comments: [] }
          : { decision: 'commented' as const, message: result.markdown.trimEnd(), comments: result.comments.map(brief) };
    return print(io, opts.json, record, {
      title, ...(target.pullRequest ? { pullRequest: target.pullRequest } : {}),
      ...(summary ? { base: summary.baseRef, head: summary.worktree ? 'the working tree' : summary.head, files: summary.total.files, additions: summary.total.additions, deletions: summary.total.deletions } : {}),
    });
  } finally {
    await published?.stop().catch(() => {});
    await served.close().catch(() => {});
  }
}
