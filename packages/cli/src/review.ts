// `raven review`: opens the review in a browser and waits. When the reviewer answers, the answer is
// printed and the command ends. This is how an agent, or a script, asks a person for a review: it
// runs the command, and what it reads back is what the person said.
//
// What the command says while it waits (where the page is) goes to standard error, so standard
// output carries the answer and nothing else.
import { loadSettings, targetFor, type EngineOptions } from '@raven/core';
import type { ChangeSetSummary, Comment } from '@raven/protocol';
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

export async function review(opts: ReviewOptions, io: ReviewIo = processIo()): Promise<number> {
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
    if (opts.json) {
      io.out(`${JSON.stringify({
        ...record,
        review: {
          title, ...(target.pullRequest ? { pullRequest: target.pullRequest } : {}),
          ...(summary ? { base: summary.baseRef, head: summary.worktree ? 'the working tree' : summary.head, files: summary.total.files, additions: summary.total.additions, deletions: summary.total.deletions } : {}),
        },
      }, null, 2)}\n`);
    } else io.out(`${record.message}\n`);
    return record.decision === 'none' ? NO_ANSWER : 0;
  } finally {
    await published?.stop().catch(() => {});
    await served.close().catch(() => {});
  }
}
