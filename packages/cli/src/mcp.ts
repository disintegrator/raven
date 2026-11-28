// `raven mcp`: raven as a Model Context Protocol server on standard input and output, for agents
// whose host speaks it. It offers what `raven review` does, as two tools: open the review of a
// checkout and say where its page is, then wait for the person's answer. Two, because a tool's
// result reaches the agent only when the tool ends: the link has to be in the person's hands before
// anybody waits on it.
//
// The wait is the long part, and it takes the shape its host can carry. To a host that takes tasks
// (the MCP Tasks extension, tasks.ts) it is a task: the call returns at once, the agent's turn is
// free, and the host brings the answer when the reviewer gives it. To any other host it is a call
// that waits a while and says to ask again.
//
// The link is the one thing the person must have before any of that. The agent is told to hand it
// on, in the result and not only in its text, since some hosts show an agent the result's record
// alone. And where the host can show a link itself (a URL elicitation), the first wait on a review
// asks it to, so the person has the link whatever the agent does.
//
// The server holds no review itself. Like the command, it asks the background process (daemon.ts,
// through ask.ts), which serves the pages and keeps the language servers. So a review opened by a
// tool is the page `raven review` gives for that checkout, and an answer given while nobody waits
// is kept for the next call.
//
// Beside the tools it offers a skill: the words that teach an agent to drive raven (skill.ts), for
// hosts that take skills over MCP. A host that does not is given the same file another way.
//
// Standard output is the protocol's own channel: nothing here, and nothing this starts, writes to it.
import { resolve as resolvePath } from 'node:path';
import { CLIENT_CAPABILITIES_META_KEY, inputRequired, McpServer, MissingRequiredClientCapabilityError, ProtocolError, ProtocolErrorCode, type InputRequiredResult, type JSONRPCMessage, type ServerContext } from '@modelcontextprotocol/server';
import { memorySkillFiles, SkillsExtension, type SkillCatalog } from '@modelcontextprotocol/server/ext/skills';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { answerOf, pageFor, type Answer, type Page } from './ask.ts';
import { version } from './build-info.ts';
import { openInBrowser } from './open.ts';
import { SKILL_NAME, skillText } from './skill.ts';
import { TASKS_EXTENSION, waitTasks, type TaskState, type ToolResult, type WaitTasks } from './tasks.ts';

export interface McpOptions {
  /** The environment the background process is found and started in. */
  env?: Record<string, string | undefined>;
  /** The folder a call means when it names none: where the server was started. */
  cwd?: string;
  /** How long wait_for_review waits when a call does not say, in seconds, for a host that does not take tasks. */
  waitSeconds?: number;
  /** How often a waiting call tells its caller that it still waits, in milliseconds. */
  tickMs?: number;
  /**
   * Whether a wait is answered with a task where the host takes one. Default: yes. With false, the
   * server says nothing of tasks, and every wait is a call that waits.
   */
  asTasks?: boolean;
  /**
   * The waits that run as tasks. A host asks about a task in calls of their own, so the waits must
   * outlive the server that started them where a server is made for each request; left out, this
   * server keeps its own.
   */
  tasks?: WaitTasks;
  /**
   * The links of the reviews opened through this process, for the host to show. Like the waits, they
   * must outlive the server that opened them; left out, this server keeps its own.
   */
  links?: Map<string, ReviewLink>;
}

/** A review's link, kept from open_review for the wait that follows. */
export interface ReviewLink {
  link: string;
  title: string;
  /** Whether the person has it already: a browser here opened it, or the host was asked to show it. */
  shown: boolean;
}

/** Names the host's answer to the request to show a review's link, in the retried call. */
const LINK_REQUEST = 'review_link';

/**
 * How long wait_for_review waits unless told otherwise, for a host that does not take tasks. Several
 * hosts give up on a tool call after 60 seconds, so the wait ends before that, with a result that
 * says to ask again. A host that lets a call run long is given a longer wait with `raven mcp --wait`.
 */
export const DEFAULT_WAIT_SECONDS = 50;
/** No call waits longer than this, whatever it asks for. */
const MAX_WAIT_SECONDS = 12 * 3600;

const instructions = (asTasks: boolean) => [
  'raven shows a person a review of the changes in a checkout, in their browser: the diff against its base, with code navigation, where they mark what they have read and comment on lines. Use it to ask the user to review your work.',
  '1. Call open_review for the checkout. Give the user the link it returns.',
  `2. Call wait_for_review with the review_id. It returns their answer: comments, or approval with none. When it says nobody has answered yet, call it again.${asTasks ? ' On a host that runs it as a task, the call comes back at once and the host brings you the answer when it is given: then do not call again.' : ''}`,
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

const fmt = (n: number) => n.toLocaleString('en-US');
const text = (value: string) => ({ type: 'text' as const, text: value });
/** A failure the agent should read: what went wrong, as the tool's result. */
const failed = (err: unknown): ToolResult => ({ content: [text(err instanceof Error ? err.message : String(err))], isError: true });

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
  next: z.string().describe('What to do now, before anything else.'),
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

const OpenInput = z.object({
  directory: z.string().optional().describe('The repository or worktree to review, as an absolute path. Default: the folder this server was started in.'),
  base: z.string().optional().describe('Review against this branch or commit. Default: the base of the branch\'s pull request, else the default branch.'),
  head: z.string().optional().describe('Review this commit instead of the working tree. Default: the working tree, uncommitted work included.'),
  title: z.string().optional().describe('A name for the review, shown on its page. Default: the pull request\'s title, else the branch.'),
});

/** The result of a wait that got its answer. */
function answered(page: Page | undefined, answer: Answer): ToolResult {
  const link = page ? { link: page.tailnet ?? page.url } : {};
  if (answer.decision === 'approved') {
    const message = 'The reviewer approved this change with no comments.';
    return { content: [text(message)], structuredContent: { decision: 'approved', message, comments: [], ...link } };
  }
  const message = answer.markdown.trimEnd();
  return {
    content: [text(message)],
    structuredContent: {
      decision: 'commented', message, ...link,
      comments: answer.comments.map((c) => ({
        path: c.anchor.path, line: c.anchor.line, ...(c.anchor.endLine ? { end_line: c.anchor.endLine } : {}), side: c.anchor.side, body: c.body, quote: c.quote,
        // The reviewer's own carry their name too; it is worth saying only for somebody else's.
        ...(c.origin && c.author ? { author: c.author } : {}),
      })),
    },
  };
}

/** The result of a wait that ended with nobody having answered. */
function unanswered(page: Page | undefined): ToolResult {
  const message = `Nobody has answered the review${page ? ` of "${page.title}"` : ''} yet. It is still open${page ? ` at ${page.tailnet ?? page.url}` : ''}. Call wait_for_review again to keep waiting: an answer given meanwhile is kept.`;
  return { content: [text(message)], structuredContent: { decision: 'none', message, comments: [], ...(page ? { link: page.tailnet ?? page.url } : {}) } };
}

/** Does the request come from a host that takes a task for an answer? It says so on each request that has to do with one. */
function takesTasks(ctx: ServerContext): boolean {
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  const declared = envelope?.[CLIENT_CAPABILITIES_META_KEY] as { extensions?: Record<string, unknown> } | undefined;
  return declared?.extensions?.[TASKS_EXTENSION] !== undefined;
}

/**
 * Can the host show the person a link (a URL elicitation)? A host of the 2026-07-28 revision says so
 * on each request; one of the 2025 revisions said so once, when it connected.
 */
function showsLinks(ctx: ServerContext, connected: { elicitation?: { url?: unknown } } | undefined): boolean {
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  const declared = (envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? connected) as { elicitation?: { url?: unknown } } | undefined;
  return declared?.elicitation?.url !== undefined;
}

/** The server: raven's tools, answered through the background process, and its skill. One is made for each connection. */
export async function createServer(options: McpOptions = {}): Promise<McpServer> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const waitSeconds = Math.min(options.waitSeconds ?? DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS);
  const tickMs = options.tickMs ?? 15_000;
  const asTasks = options.asTasks ?? true;
  const tasks = options.tasks ?? waitTasks({ env, answered, unanswered, failed });
  const links = options.links ?? new Map<string, ReviewLink>();
  const server = new McpServer({ name: 'raven', title: 'Raven', version }, { instructions: instructions(asTasks) });
  (await skills()).attach(server);

  const WaitInput = z.object({
    review_id: z.string().describe('The review_id that open_review returned.'),
    timeout_seconds: z.number().int().min(0).max(MAX_WAIT_SECONDS).optional().describe(`How long to wait for an answer, in seconds. Default: ${waitSeconds}${asTasks ? ' for a call that waits; no limit for a wait that runs as a task' : ''}. A person may take long: where the host lets a tool call run that long, wait minutes or hours in one call.`),
  });

  const openReview = async ({ directory, base, head, title }: z.infer<typeof OpenInput>): Promise<ToolResult> => {
    try {
      const { page, older } = await pageFor({
        op: 'review', dir: resolvePath(cwd, directory ?? '.'), wait: false,
        ...(base ? { base } : {}), ...(head ? { head } : {}), ...(title ? { title } : {}),
      }, env);
      const link = page.tailnet ?? page.url;
      // As the command does: a page that was open already is where the reviewer is, and one that is
      // published is meant for another machine than this one.
      const opening = !page.existing && !page.tailnet && openInBrowser(page.url, env);
      // Kept for the wait, which may ask the host to show it. Asking again for the same review keeps what was shown.
      links.set(page.id, { link, title: page.title, shown: opening || (links.get(page.id)?.shown ?? false) });
      const next = `Write this link in your reply to the user now, on a line of its own, and say the review is waiting for them there: they see your reply, not this result. Only then call wait_for_review with review_id "${page.id}". Do not open the link or answer the review yourself.`;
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
          already_open: page.existing, browser_opened: opening, notes, next,
        },
      };
    } catch (err) {
      return failed(err);
    }
  };

  /** The wait as a task, for a host that takes one: answered at once, and the host asks how it stands from then on. */
  const waitAsTask = async ({ review_id: id, timeout_seconds: asked }: z.infer<typeof WaitInput>): Promise<ToolResult> => {
    try {
      // A wait that runs as a task ends when it is answered or cancelled; a call can still ask for an earlier end.
      const task = await tasks.start(id, asked === undefined ? undefined : asked * 1000);
      // The SDK's types know no task for an answer; its encoder lets one through for a tool call.
      return { resultType: 'task', ...task } as unknown as ToolResult;
    } catch (err) {
      // No review, no task: said as the tool's own result.
      return failed(err);
    }
  };

  /**
   * Before the first wait on a review, a host that can show the person a link is asked to show this
   * one, so they have it whatever the agent said. The host shows it, and calls again with the
   * person's answer (on the 2025 revisions the SDK asks the host itself, and calls this again).
   * Whatever they answered, the wait then goes on: a declined link is still the review's page, and
   * the agent was told to give it too. Each review's link is asked about once.
   */
  const showLink = (id: string, ctx: ServerContext): InputRequiredResult | undefined => {
    if (ctx.mcpReq.inputResponses?.[LINK_REQUEST] !== undefined) return undefined;
    const review = links.get(id);
    if (!review || review.shown || !showsLinks(ctx, server.server.getClientCapabilities())) return undefined;
    review.shown = true;
    return inputRequired({
      inputRequests: {
        [LINK_REQUEST]: inputRequired.elicitUrl({
          url: review.link,
          message: `Your review of "${review.title}" is waiting for you at this page. Your comments, or your approval, go back to the agent.`,
        }),
      },
    });
  };

  /** The wait as a call that waits, for every other host: it ends after a while, saying to ask again. */
  const waitForReview = async ({ review_id: id, timeout_seconds: asked }: z.infer<typeof WaitInput>, ctx: ServerContext): Promise<ToolResult> => {
    try {
      const seconds = Math.min(asked ?? waitSeconds, MAX_WAIT_SECONDS);
      // A caller that asked to hear of progress is told that the wait goes on: some hosts give up on a silent call.
      const token = ctx.mcpReq._meta?.progressToken;
      const { page, answer } = await answerOf(id, {
        ms: seconds * 1000, signal: ctx.mcpReq.signal, env, tickMs,
        ...(token === undefined ? {} : {
          tick: (waited: number, on: Page) => void ctx.mcpReq.notify({
            method: 'notifications/progress',
            params: { progressToken: token, progress: waited, total: Math.max(seconds, waited), message: `Waiting for the review of "${on.title}" to be answered, at ${on.tailnet ?? on.url}` },
          }).catch(() => {}),
        }),
      });
      return answer ? answered(page, answer) : unanswered(page);
    } catch (err) {
      return failed(err);
    }
  };

  // The tools as hosts list them. What answers a call to one is set below, in place of the SDK's own.
  server.registerTool('open_review', {
    title: 'Open a review',
    description: [
      'Opens the review of a checkout for the user and returns the link to its page. The page shows the change against its base (uncommitted work included), with code navigation; the user marks what they have read and comments on lines.',
      'Write the link in your reply to the user (they see your reply, not tool results), then call wait_for_review with the review_id to wait for their answer. Do not open the link or answer the review yourself.',
      'Asking again for the same checkout returns the same page, with the user\'s marks and comments as they left them.',
    ].join(' '),
    inputSchema: OpenInput,
    outputSchema: Opened,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, openReview);
  server.registerTool('wait_for_review', {
    title: 'Wait for the review\'s answer',
    description: [
      'Waits for the user\'s answer to a review that open_review opened, and returns it: their comments as Markdown (each with its file, line and the code it is about), or approval with no comments.',
      ...(asTasks ? ['On a host that runs tools as tasks, the call comes back at once with a task, and the host brings you the answer when the user gives it: do not call again, and go on only with work that does not depend on the review.'] : []),
      `${asTasks ? 'On any other host it' : 'It'} waits up to timeout_seconds (default ${waitSeconds}). When nobody has answered by then, decision is "none": the page stays open and nothing is lost, so call it again to keep waiting. An answer given while nobody waits is kept for the next call.`,
      'Comments returned here count as sent: address each one, and say what you did about it.',
    ].join(' '),
    inputSchema: WaitInput,
    outputSchema: Answered,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, waitForReview);

  // Calls are answered here and not by the SDK's own handler, which holds every result to the tool's
  // declared output: a task is the one answer that is not that. So the two things that handler did
  // for these tools are done here: an unknown tool is refused, and arguments are checked.
  const refused = (tool: string, error: z.ZodError) => failed(new Error(`Input validation error: Invalid arguments for tool ${tool}: ${z.prettifyError(error)}`));
  server.server.setRequestHandler('tools/call', async (request, ctx) => {
    const { name } = request.params;
    const given = request.params.arguments ?? {};
    if (name === 'open_review') {
      const args = OpenInput.safeParse(given);
      return args.success ? openReview(args.data) : refused(name, args.error);
    }
    if (name === 'wait_for_review') {
      const args = WaitInput.safeParse(given);
      if (!args.success) return refused(name, args.error);
      const showing = showLink(args.data.review_id, ctx);
      if (showing) return showing;
      // A host that takes tasks says so on each call that can become one, and only such a call is answered with one.
      return asTasks && takesTasks(ctx) ? waitAsTask(args.data) : waitForReview(args.data, ctx);
    }
    throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Tool ${name} not found`);
  });

  if (!asTasks) return server;

  // The Tasks extension: declared, and its three questions answered. As the extension has it, they
  // are answered only to a host that says it takes tasks, and a task nobody knows is an error of
  // the protocol, not a result.
  server.server.registerCapabilities({ extensions: { [TASKS_EXTENSION]: {} } });
  const TaskRef = z.object({ taskId: z.string() });
  const forTasks = (ctx: ServerContext) => {
    if (!takesTasks(ctx)) throw new MissingRequiredClientCapabilityError({ requiredCapabilities: { extensions: { [TASKS_EXTENSION]: {} } } });
  };
  const known = (task: TaskState | undefined): TaskState => {
    if (!task) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'There is no task of that id here.');
    return task;
  };
  server.server.setRequestHandler('tasks/get', { params: TaskRef }, async ({ taskId }, ctx) => {
    forTasks(ctx);
    const task = known(await tasks.get(taskId));
    // What a finished task carries is the tool's result as a call would have returned it on this
    // revision, where every result says what kind it is.
    return { ...task, ...(task.result ? { result: { resultType: 'complete', ...task.result } } : {}) };
  });
  server.server.setRequestHandler('tasks/cancel', { params: TaskRef }, async ({ taskId }, ctx) => {
    forTasks(ctx);
    known(await tasks.cancel(taskId));
    return {};
  });
  // A wait asks its host for nothing, so there is never anything to answer: the task is checked to
  // exist, and that is all. Nothing is handed over here: this answer has no room for a result. (What
  // a host sends as answers is not looked at: the SDK takes it out of the request before this sees
  // it, and the extension has a server pass over answers it did not ask for.)
  server.server.setRequestHandler('tasks/update', { params: TaskRef }, async ({ taskId }, ctx) => {
    forTasks(ctx);
    known(tasks.peek(taskId));
    return {};
  });

  return server;
}

/**
 * Standard input and output, with one thing put right on the way out. The SDK holds every answer to
 * a tool call to a tool's result, and gives one that has no `content` an empty one. A task is not a
 * tool's result and has none: it leaves as the extension describes it.
 */
class Wire extends StdioServerTransport {
  override send(message: JSONRPCMessage): Promise<void> {
    const result = (message as { result?: Record<string, unknown> }).result;
    if (result?.resultType !== 'task' || !Array.isArray(result.content) || result.content.length > 0) return super.send(message);
    const { content: _empty, ...task } = result;
    return super.send({ ...message, result: task } as JSONRPCMessage);
  }
}

/** Serves the tools on standard input and output until the host goes away. */
export function runMcp(options: McpOptions = {}): Promise<void> {
  return new Promise((resolve) => {
    const env = options.env ?? process.env;
    // One host, one process: its waits are kept here, whichever server instance a call reaches.
    const tasks = options.tasks ?? waitTasks({ env, answered, unanswered, failed });
    const links = options.links ?? new Map<string, ReviewLink>();
    const handle = serveStdio(() => createServer({ ...options, tasks, links }), {
      transport: new Wire(),
      onerror: (err) => void process.stderr.write(`raven mcp: ${err.message}\n`),
    });
    // The host going away ends its waits: the background process then knows nobody waits.
    const done = () => {
      tasks.close();
      resolve();
    };
    // The host closing its end is how a session ends; a signal ends it too.
    process.stdin.once('end', done);
    process.stdin.once('close', done);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => void handle.close().then(done, done));
  });
}
