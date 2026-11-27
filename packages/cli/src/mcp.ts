// `raven mcp`: raven as a Model Context Protocol server on standard input and output, for agents
// whose host speaks it. It offers what `raven review` does, as two tools: open the review of a
// checkout and say where its page is, then wait for the person's answer. Two, because a tool's
// result reaches the agent only when the tool ends: the link has to be in the person's hands before
// anybody waits on it.
//
// The server holds no review itself. Like the command, it asks the background process (daemon.ts),
// which serves the pages and keeps the language servers. So a review opened by a tool is the page
// `raven review` gives for that checkout, and an answer given while nobody waits is kept for the
// next call.
//
// Beside the tools it offers a skill: the words that teach an agent to drive raven (skill.ts), for
// hosts that take skills over MCP. A host that does not is given the same file another way.
//
// Standard output is the protocol's own channel: nothing here, and nothing this starts, writes to it.
import { resolve as resolvePath } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { memorySkillFiles, SkillsExtension, type SkillCatalog } from '@modelcontextprotocol/server/ext/skills';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { connect, ensure, hear, say, type Event, type Request } from './background.ts';
import { version } from './build-info.ts';
import { openInBrowser } from './open.ts';
import { SKILL_NAME, skillText } from './skill.ts';

export interface McpOptions {
  /** The environment the background process is found and started in. */
  env?: Record<string, string | undefined>;
  /** The folder a call means when it names none: where the server was started. */
  cwd?: string;
  /** How long wait_for_review waits when a call does not say, in seconds. */
  waitSeconds?: number;
  /** How often a waiting call tells its caller that it still waits, in milliseconds. */
  tickMs?: number;
}

/**
 * How long wait_for_review waits unless told otherwise. Several hosts give up on a tool call after 60
 * seconds, so the wait ends before that, with a result that says to ask again. A host that lets a
 * call run long is given a longer wait with `raven mcp --wait`.
 */
export const DEFAULT_WAIT_SECONDS = 50;
/** No call waits longer than this, whatever it asks for. */
const MAX_WAIT_SECONDS = 12 * 3600;
/** A call that asks for no wait at all still gives an answer that is ready the time to arrive. */
const GRACE_MS = 500;
/** Who waits, as the page says it: "An agent is waiting for your answer". */
const WHO = 'An agent';

const INSTRUCTIONS = [
  'raven shows a person a review of the changes in a checkout, in their browser: the diff against its base, with code navigation, where they mark what they have read and comment on lines. Use it to ask the user to review your work.',
  '1. Call open_review for the checkout. Give the user the link it returns.',
  '2. Call wait_for_review with the review_id. It returns their answer: comments, or approval with none. When it says nobody has answered yet, call it again.',
  'Address every comment, and say what you did about each. Never open the link or answer the review yourself.',
  // A host that takes skills over MCP lists the skill itself. Any other can still read it: it is a resource.
  `The skill "${SKILL_NAME}" that this server offers (the resource skill://${SKILL_NAME}/SKILL.md) says the rest: the command for a shell, sharing a review, and what to do when something is off.`,
].join('\n');

let catalog: Promise<SkillCatalog> | undefined;
/**
 * The skills this server hands to hosts through the MCP Skills extension: one, raven's own, as one
 * file. It is the text built into the command, so it cannot change while the process runs; one
 * catalog serves every connection. Strict: a skill that breaks the format's rules is a failure
 * here, where a test sees it, not a warning in a host's log.
 */
export function skills(): Promise<SkillCatalog> {
  return (catalog ??= SkillsExtension.load(memorySkillFiles({ [`${SKILL_NAME}/SKILL.md`]: skillText }), {
    strict: true,
    // The same words for everybody, and the same for as long as this process runs.
    cacheHint: { ttlMs: 3_600_000, cacheScope: 'public' },
  }));
}

type Page = Extract<Event, { event: 'session' }>;
type Answer = Extract<Event, { event: 'answer' }>;

const GONE = 'That review is not open any more: the background process has ended or closed it since. Call open_review again; the reviewer\'s marks and comments are kept.';
const fmt = (n: number) => n.toLocaleString('en-US');
const text = (value: string) => ({ type: 'text' as const, text: value });
/** A failure the agent should read: what went wrong, as the tool's result. */
const failed = (err: unknown) => ({ content: [text(err instanceof Error ? err.message : String(err))], isError: true });

/** Where the page of a checkout's review is. Starts the background process when it is not running; waits for nothing. */
async function pageFor(request: Extract<Request, { op: 'review' }>, env: Record<string, string | undefined>): Promise<{ page: Page; older: boolean }> {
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

interface Waiting {
  /** How long to wait, in milliseconds. */
  ms: number;
  /** Aborted when the caller stops waiting: it cancelled the call, or went away. */
  signal: AbortSignal;
  env: Record<string, string | undefined>;
  tickMs: number;
  /** Called every tickMs while waiting, with the seconds waited so far. */
  tick?: (seconds: number, page: Page) => void;
}

/**
 * Waits on an open review until it is answered, the time runs out, or the caller stops waiting. With
 * no answer, nothing is lost: the connection ends, the background process knows nobody waits, and an
 * answer given later is kept for the next call.
 */
async function answerOf(id: string, how: Waiting): Promise<{ page?: Page; answer?: Answer }> {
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
      if (how.signal.aborted) return stop();
      how.signal.addEventListener('abort', stop, { once: true });
      hear<Event>(socket, (message) => {
        if (message === undefined) return reject(new Error(page ? 'The background process ended before the review was answered. Call open_review again; the reviewer\'s marks and comments are kept.' : GONE));
        if (message.event === 'error') return reject(new Error(message.message));
        if (message.event === 'session') {
          page = message;
          timer = setTimeout(stop, Math.max(how.ms, GRACE_MS));
          const { tick } = how;
          if (tick) ticker = setInterval(() => tick(Math.round((Date.now() - started) / 1000), message), how.tickMs);
          return;
        }
        if (message.event === 'answer') {
          // Only now are the comments marked as sent: this server has them, and hands them on.
          say(socket, { op: 'ack' });
          resolve({ ...(page ? { page } : {}), answer: message });
        }
      });
      say(socket, { op: 'wait', id, who: WHO });
    });
  } finally {
    clearTimeout(timer);
    clearInterval(ticker);
    how.signal.removeEventListener('abort', stop);
    // Ended after what was written to it has gone out (the word that the answer arrived).
    socket.end();
  }
}

const Opened = z.object({
  review_id: z.string().describe('Names this review. Give it to wait_for_review.'),
  link: z.string().describe('The page to give the user: on their tailnet when it is published there, else on the machine raven runs on.'),
  local_url: z.string().describe('The page on the machine raven runs on.'),
  tailnet_url: z.string().optional().describe('The same page on the user\'s tailnet, when it is published there.'),
  title: z.string(),
  pull_request: z.number().int().optional().describe('The pull request of the checked-out branch, when it has one.'),
  base: z.string().optional().describe('What the change is reviewed against.'),
  head: z.string().optional().describe('What is reviewed: "the working tree", or a commit.'),
  files: z.number().int().optional(),
  additions: z.number().int().optional(),
  deletions: z.number().int().optional(),
  already_open: z.boolean().describe('True when the review was open before this call: this is the same page as before.'),
  browser_opened: z.boolean().describe('True when the page was also opened in a browser on the machine raven runs on.'),
  notes: z.array(z.string()).describe('Things worth telling the user about how the page is served.'),
});

const Answered = z.object({
  decision: z.enum(['commented', 'approved', 'none']).describe('commented: the user sent comments. approved: they approved with none. none: nobody has answered yet.'),
  message: z.string().describe('The comments as Markdown, grouped by file, each with its line and the code it is about; or one sentence saying what happened.'),
  comments: z.array(z.object({
    path: z.string(),
    line: z.number().int(),
    end_line: z.number().int().optional(),
    side: z.enum(['old', 'new']).describe('new: the code as changed. old: code the change removed.'),
    body: z.string(),
    quote: z.string().describe('The code the comment is about.'),
    author: z.string().optional().describe('Who wrote it, when it was not the reviewer: somebody the review was shared with.'),
  })),
  link: z.string().optional().describe('Where the review is, for as long as it is open.'),
});

/** The server: raven's tools, answered through the background process, and its skill. One is made for each connection. */
export async function createServer(options: McpOptions = {}): Promise<McpServer> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const waitSeconds = Math.min(options.waitSeconds ?? DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS);
  const tickMs = options.tickMs ?? 15_000;
  const server = new McpServer({ name: 'raven', title: 'Raven', version }, { instructions: INSTRUCTIONS });
  (await skills()).attach(server);

  server.registerTool('open_review', {
    title: 'Open a review',
    description: [
      'Opens the review of a checkout for the user and returns the link to its page. The page shows the change against its base (uncommitted work included), with code navigation; the user marks what they have read and comments on lines.',
      'Give the user the link, then call wait_for_review with the review_id to wait for their answer. Do not open the link or answer the review yourself.',
      'Asking again for the same checkout returns the same page, with the user\'s marks and comments as they left them.',
    ].join(' '),
    inputSchema: z.object({
      directory: z.string().optional().describe('The repository or worktree to review, as an absolute path. Default: the folder this server was started in.'),
      base: z.string().optional().describe('Review against this branch or commit. Default: the base of the branch\'s pull request, else the default branch.'),
      head: z.string().optional().describe('Review this commit instead of the working tree. Default: the working tree, uncommitted work included.'),
      title: z.string().optional().describe('A name for the review, shown on its page. Default: the pull request\'s title, else the branch.'),
    }),
    outputSchema: Opened,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ directory, base, head, title }) => {
    try {
      const { page, older } = await pageFor({
        op: 'review', dir: resolvePath(cwd, directory ?? '.'), wait: false,
        ...(base ? { base } : {}), ...(head ? { head } : {}), ...(title ? { title } : {}),
      }, env);
      const link = page.tailnet ?? page.url;
      // As the command does: a page that was open already is where the reviewer is, and one that is
      // published is meant for another machine than this one.
      const opening = !page.existing && !page.tailnet && openInBrowser(page.url, env);
      const s = page.summary;
      const notes = [
        ...page.notes,
        ...(older ? ['The background process runs older code than this server, and has reviews open. "raven background stop" ends it; the next review starts the new code.'] : []),
      ];
      const what = s ? `${fmt(s.files)} file${s.files === 1 ? '' : 's'}, +${fmt(s.additions)} -${fmt(s.deletions)} against ${s.base}` : 'the change could not be read ahead; the page will say why';
      const lines = [
        `The review of "${page.title}" is open: ${what}.${page.existing ? ' It was open already: this is the same page as before.' : ''}`,
        `Give the user this link, and tell them the review is waiting for them there${opening ? ' (it is also opening in a browser on this machine)' : ''}:`,
        link,
        page.tailnet ? 'It is an address on their tailnet.' : 'It is an address on the machine raven runs on.',
        ...notes,
        `Do not open the link or answer the review yourself. Then call wait_for_review with review_id "${page.id}" to wait for their answer.`,
      ];
      return {
        content: [text(lines.join('\n'))],
        structuredContent: {
          review_id: page.id, link, local_url: page.url, ...(page.tailnet ? { tailnet_url: page.tailnet } : {}),
          title: page.title, ...(page.pullRequest ? { pull_request: page.pullRequest } : {}),
          ...(s ? { base: s.base, head: s.head, files: s.files, additions: s.additions, deletions: s.deletions } : {}),
          already_open: page.existing, browser_opened: opening, notes,
        },
      };
    } catch (err) {
      return failed(err);
    }
  });

  server.registerTool('wait_for_review', {
    title: 'Wait for the review\'s answer',
    description: [
      'Waits for the user\'s answer to a review that open_review opened, and returns it: their comments as Markdown (each with its file, line and the code it is about), or approval with no comments.',
      `It waits up to timeout_seconds (default ${waitSeconds}). When nobody has answered by then, decision is "none": the page stays open and nothing is lost, so call it again to keep waiting. An answer given while nobody waits is kept for the next call.`,
      'Comments returned here count as sent: address each one, and say what you did about it.',
    ].join(' '),
    inputSchema: z.object({
      review_id: z.string().describe('The review_id that open_review returned.'),
      timeout_seconds: z.number().int().min(0).max(MAX_WAIT_SECONDS).optional().describe(`How long to wait for an answer, in seconds. Default: ${waitSeconds}. A person may take long: where the host lets a tool call run that long, wait minutes or hours in one call.`),
    }),
    outputSchema: Answered,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ review_id: id, timeout_seconds: asked }, ctx) => {
    try {
      const seconds = Math.min(asked ?? waitSeconds, MAX_WAIT_SECONDS);
      // A caller that asked to hear of progress is told that the wait goes on: some hosts give up on a silent call.
      const token = ctx.mcpReq._meta?.progressToken;
      const { page, answer } = await answerOf(id, {
        ms: seconds * 1000, signal: ctx.mcpReq.signal, env, tickMs,
        ...(token === undefined ? {} : {
          tick: (waited: number, on: Page) => void ctx.mcpReq.notify({
            method: 'notifications/progress',
            params: { progressToken: token, progress: waited, total: Math.max(seconds, waited), message: `Waiting for the review of "${on.title}" to be answered.` },
          }).catch(() => {}),
        }),
      });
      const link = page ? { link: page.tailnet ?? page.url } : {};
      if (!answer) {
        const message = `Nobody has answered the review${page ? ` of "${page.title}"` : ''} yet. It is still open${page ? ` at ${page.tailnet ?? page.url}` : ''}. Call wait_for_review again to keep waiting: an answer given meanwhile is kept.`;
        return { content: [text(message)], structuredContent: { decision: 'none' as const, message, comments: [], ...link } };
      }
      if (answer.decision === 'approved') {
        const message = 'The reviewer approved this change with no comments.';
        return { content: [text(message)], structuredContent: { decision: 'approved' as const, message, comments: [], ...link } };
      }
      const message = answer.markdown.trimEnd();
      return {
        content: [text(message)],
        structuredContent: {
          decision: 'commented' as const, message, ...link,
          comments: answer.comments.map((c) => ({
            path: c.anchor.path, line: c.anchor.line, ...(c.anchor.endLine ? { end_line: c.anchor.endLine } : {}), side: c.anchor.side, body: c.body, quote: c.quote,
            // The reviewer's own carry their name too; it is worth saying only for somebody else's.
            ...(c.origin && c.author ? { author: c.author } : {}),
          })),
        },
      };
    } catch (err) {
      return failed(err);
    }
  });

  return server;
}

/** Serves the tools on standard input and output until the host goes away. */
export function runMcp(options: McpOptions = {}): Promise<void> {
  return new Promise((resolve) => {
    const handle = serveStdio(() => createServer(options), {
      onerror: (err) => void process.stderr.write(`raven mcp: ${err.message}\n`),
    });
    // The host closing its end is how a session ends; a signal ends it too.
    process.stdin.once('end', () => resolve());
    process.stdin.once('close', () => resolve());
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => void handle.close().then(resolve, resolve));
  });
}
