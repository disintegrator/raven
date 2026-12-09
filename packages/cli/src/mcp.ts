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
import { checkDiagram } from '@raven/core';
import type { Thread } from '@raven/protocol';
import { z } from 'zod';
import { answerOf, describe, focusOn, inquire, orderInquiries, pageFor, removeInquiries, replyTo, showAs, WHO, type Answer, type Page } from './ask.ts';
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
  'To explain a change to the user ("how does X work in this PR?"): call open_review, then describe_review for what the review holds, read the code, and call add_inquiry with an answer in a summary written in Markdown (check a mermaid diagram in it with check_diagram first), which opens it in a panel of its own, and the places in the code that show it, each with a note; set numbered when the stops are steps to follow in order. They walk it in the review. It asks nothing of them: do not wait for an answer to it. remove_inquiry takes one out, and order_inquiries sets the order the outline lists them in.',
  `The user may write follow-ups under notes and summaries, and ask them. They come through wait_for_review, with an answer or alone (decision "asked"), each with its note and what was said under it before. Reply to each with reply_to_followups, then call wait_for_review again. Change code only when a follow-up asks for a change.${asTasks ? ' On a host that runs tools as tasks, add_inquiry and reply_to_followups come back as a wait of their own, which ends with what the user does next: do not call wait_for_review after them.' : ''}`,
  'To spare the user lines that need no reading: call describe_review, then focus_review with runs of changed lines to fold, each with why; configure_review sets the view the review shows.',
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

const FollowupOut = z.object({
  followup_id: z.string().describe('Give it to reply_to_followups, with your reply.'),
  asks: z.string().describe('What the user asks or says, in plain text.'),
  author: z.string().optional().describe('Who asked.'),
  inquiry: z.string().describe('The title of the line of inquiry it is asked in.'),
  path: z.string().optional().describe('The file of the note it is under. Absent for a follow-up on the summary a line of inquiry opens with.'),
  line: z.number().int().optional(),
  end_line: z.number().int().optional(),
  note: z.string().optional().describe('The note it is under.'),
  note_author: z.string().optional().describe('Who wrote the note, or the line of inquiry: an agent, or the user.'),
  code: z.string().optional().describe('The lines the note is about.'),
  summary: z.string().optional().describe('The summary the line of inquiry opens with, for a follow-up on it.'),
  gone: z.boolean().optional().describe('True when the note, or its line of inquiry, has since been taken out of the review or written anew: it is given as it read.'),
  earlier: z.array(z.object({ asked: z.string(), reply: z.string().optional() })).describe('What was asked under the same note before, and replied, oldest first.'),
});

const Answered = z.object({
  decision: z.enum(['commented', 'approved', 'asked', 'none']).describe('commented: the user sent comments. approved: they approved with none. asked: they asked follow-ups under notes, and nothing more yet. none: nobody has answered yet.'),
  message: z.string().describe('The comments as Markdown, grouped by file, each with its line and the code it is about; or one sentence saying what happened. Then the follow-ups, when there are any.'),
  comments: z.array(z.object({
    path: z.string(),
    line: z.number().int(),
    end_line: z.number().int().optional(),
    side: z.enum(['old', 'new']).describe('new: the code as changed. old: code the change removed.'),
    body: z.string(),
    quote: z.string().describe('The code the comment is about.'),
    author: z.string().optional().describe('Who wrote it, when it was not the reviewer: somebody the review was shared with.'),
  })),
  followups: z.array(FollowupOut).optional().describe('Questions or remarks the user wrote under notes, or under a line of inquiry\'s summary, each with its note and what was said under it before. Reply to each with reply_to_followups.'),
  link: z.string().optional().describe('Where the review is, for as long as it is open.'),
  next: z.string().optional().describe('What to do now, when there are follow-ups.'),
});

const ReplyInput = z.object({
  review_id: z.string().describe('The review_id that open_review returned.'),
  replies: z.array(z.object({
    followup_id: z.string().describe('The followup_id wait_for_review, or this tool, gave.'),
    reply: z.string().trim().min(1).max(12000).describe('Your reply, in Markdown, shown under the follow-up. Headings, lists, `code`, code blocks and tables show as such; a code block marked mermaid is drawn as a diagram; raw HTML shows as text. When the follow-up asked for a change and you made it, say what you changed, and where.'),
  })).min(1).max(100).describe('One reply for each follow-up you were given.'),
});
const Replied = z.object({
  replied: z.number().int().describe('How many replies were written.'),
  followups: z.array(FollowupOut).describe('Follow-ups the user asked while you worked: yours now, to reply to as well.'),
  link: z.string(),
  message: z.string(),
  next: z.string().describe('What to do now.'),
  // On a host that runs tools as tasks, the call becomes the wait: it ends with the user's answer.
  decision: Answered.shape.decision.optional(),
  comments: Answered.shape.comments.optional(),
});

const InquiryInput = z.object({
  review_id: z.string().describe('The review_id that open_review returned.'),
  title: z.string().min(1).max(200).describe('The question this answers, as the user would ask it: "How a certificate is renewed". Writing one of the same title again replaces it.'),
  summary: z.string().trim().min(1).max(12000).describe('The answer to the question, in Markdown: what the stops add up to. It opens the line of inquiry, in a panel of its own beside the code, before the first stop. Headings, lists, `code`, code blocks and tables show as such; a code block marked mermaid is drawn as a diagram; raw HTML shows as text.'),
  numbered: z.boolean().optional().describe('True when the stops are steps to follow in order, as a flow through the code nearly always is: each note then shows its number ("2 / 5") in large type, so the user keeps their place as they walk it. Leave it out only when the stops are separate places that can be read in any order.'),
  stops: z.array(z.object({
    path: z.string().describe('A file, from the repository\'s root. Any file as it stands in the checkout, changed or not.'),
    line: z.number().int().positive().optional().describe('The first line the note is about. Leave it out for a note about the file as a whole.'),
    end_line: z.number().int().positive().optional().describe('The last line, when the note is about more than one.'),
    note: z.string().min(1).max(4000).describe('What to see here and why it matters to the question. Plain text; put names from the code in backticks.'),
  })).min(1).max(40).describe('The places that show it, in the order to read them: where it starts, then what that calls or changes.'),
});
const CheckInput = z.object({
  diagrams: z.array(z.string().min(1).max(50_000)).min(1).max(20).describe('Each a Mermaid diagram as it would go inside a ```mermaid code block, without the fence.'),
});
const Checked = z.object({
  diagrams: z.array(z.object({
    drawn: z.boolean(),
    kind: z.string().optional().describe('What kind it was read as: "flowchart", "sequence", "pie" and so on.'),
    width: z.number().int().optional().describe('Its width in pixels as drawn. The panel it is shown in is about 600 wide: a wider diagram is shrunk to fit.'),
    height: z.number().int().optional(),
    error: z.string().optional().describe('Why it could not be drawn: for one that does not parse, the line, with a caret under where it went wrong.'),
  })),
  message: z.string(),
});
const DescribeInput = z.object({ review_id: z.string().describe('The review_id that open_review returned.') });
const DescribedOut = z.object({
  title: z.string(),
  base: z.string().describe('What the change is reviewed against.'),
  head: z.string().describe('What is reviewed: "the working tree", or a commit.'),
  files: z.array(z.object({
    path: z.string(), status: z.string(), additions: z.number().int(), deletions: z.number().int(),
    skipped: z.boolean().optional().describe('True when a rule leaves the file out of the review: generated code, a lockfile.'),
    units: z.array(z.object({ name: z.string(), kind: z.string(), lines: z.tuple([z.number().int(), z.number().int()]).optional().describe('First and last line in the file as it stands; absent for a declaration the change removed.') })).describe('The changed declarations: what the review shows the user, one at a time.'),
    added: z.array(z.tuple([z.number().int(), z.number().int()])).optional().describe('The runs of lines the change adds, first and last, in the file as it stands: what a fold on the new side can take.'),
    removed: z.array(z.tuple([z.number().int(), z.number().int()])).optional().describe('The runs of lines the change removes, first and last, in the file as it was: what a fold on the old side can take.'),
  })),
  more_files: z.number().int().optional().describe('How many more files the change has than are listed here.'),
  inquiries: z.array(z.object({ id: z.string(), title: z.string(), author: z.string(), stops: z.number().int() })).describe('The lines of inquiry already written into this review, in the order the outline lists them. remove_inquiry and order_inquiries take their ids.'),
  focus: z.object({ folds: z.number().int(), view: z.enum(['focus', 'diff', 'file']), by: z.enum(['agent', 'settings']) }).describe('How many runs are folded away, and the view the review opens in: one an agent asked for, or the user\'s settings.'),
  link: z.string(),
});
const Ranges = (r: Array<[number, number]> | undefined) => (r ?? []).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(' ');
const FocusInput = z.object({
  review_id: z.string().describe('The review_id that open_review returned.'),
  folds: z.array(z.object({
    path: z.string().describe('A file of the change, from the repository\'s root.'),
    side: z.enum(['new', 'old']).default('new').describe('new: lines the change adds, numbered in the file as it stands. old: lines it removes, numbered in the file as it was.'),
    line: z.number().int().positive().describe('The first line to fold.'),
    end_line: z.number().int().positive().optional().describe('The last line to fold, when more than one.'),
    why: z.string().min(1).max(300).describe('What the folded lines are, in a few words, so the user can judge without reading them: "the rename of `cc_delim_re`, at each call", "imports", "the same assertion for each case".'),
  })).max(400).describe('Runs of changed lines that need no reading. An empty list unfolds everything.'),
});
const Focused = z.object({ folds: z.number().int(), lines: z.number().int().describe('How many changed lines the folds take.'), link: z.string(), message: z.string() });
const ConfigureInput = z.object({
  review_id: z.string().describe('The review_id that open_review returned.'),
  view: z.enum(['focus', 'diff', 'file']).describe('focus: the changes, with the runs you folded shown as one row each. diff: every changed line. file: every line of each file.'),
});
const Configured = z.object({ view: z.enum(['focus', 'diff', 'file']), link: z.string(), message: z.string() });
/** No more files than this are listed: a larger change is described by its largest files. */
const DESCRIBE_FILES = 300;
const Inquired = z.object({
  inquiry_id: z.string(),
  title: z.string(),
  stops: z.number().int(),
  link: z.string().describe('The review\'s page, where the user walks it.'),
  message: z.string(),
  // On a host that runs tools as tasks, the call becomes the wait: it ends with the user's answer.
  decision: Answered.shape.decision.optional(),
  comments: Answered.shape.comments.optional(),
  followups: Answered.shape.followups,
  next: Answered.shape.next,
});

const InquiriesInput = z.object({
  review_id: z.string().describe('The review_id that open_review returned.'),
  inquiry_ids: z.array(z.string()).min(1).describe('Ids of lines of inquiry, as add_inquiry and describe_review give them.'),
});
const InquiriesOut = z.object({
  inquiries: z.array(z.object({ id: z.string(), title: z.string() })).describe('The lines of inquiry the review has now, in the order the outline lists them.'),
  link: z.string(),
  message: z.string(),
});

const OpenInput = z.object({
  directory: z.string().optional().describe('The repository or worktree to review, as an absolute path. Default: the folder this server was started in.'),
  base: z.string().optional().describe('Review against this branch or commit. Default: the base of the branch\'s pull request, else the default branch.'),
  head: z.string().optional().describe('Review this commit instead of the working tree. Default: the working tree, uncommitted work included.'),
  title: z.string().optional().describe('A name for the review, shown on its page. Default: the pull request\'s title, else the branch.'),
});

/** The follow-ups asked in these threads, for an agent: each with its note, and what was said under it before. */
function followupsOf(threads: readonly Thread[]): Array<z.infer<typeof FollowupOut>> {
  return threads.flatMap((t) => {
    const a = t.about;
    const earlier = t.followups.filter((f) => f.state === 'answered').map((f) => ({ asked: f.body, ...(f.reply ? { reply: f.reply.body } : {}) }));
    return t.followups.filter((f) => f.state === 'asked').map((f) => ({
      followup_id: f.id, asks: f.body, ...(f.author ? { author: f.author } : {}), inquiry: a.title,
      ...(a.path !== undefined ? { path: a.path } : {}), ...(a.line !== undefined ? { line: a.line } : {}), ...(a.endLine !== undefined ? { end_line: a.endLine } : {}),
      ...(a.note !== undefined ? { note: a.note } : {}), ...(a.author ? { note_author: a.author } : {}),
      ...(a.code !== undefined ? { code: a.code } : {}), ...(a.summary !== undefined ? { summary: a.summary } : {}),
      ...(t.gone ? { gone: true } : {}), earlier,
    }));
  });
}

/** A block of text quoted in Markdown, each line of it. */
const quoted = (s: string) => s.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
/** A code block that what it holds cannot end early. */
const fenced = (s: string) => {
  const fence = '`'.repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}\n${s}\n${fence}`;
};

/** Follow-ups as an agent reads them: each under a heading, with its note, what came before, and what it asks. */
function followupsText(list: ReadonlyArray<z.infer<typeof FollowupOut>>): string {
  return list.map((f) => {
    const where = f.path === undefined ? 'its summary' : `the note on ${f.path}${f.line === undefined ? '' : `:${f.line}${f.end_line && f.end_line !== f.line ? `-${f.end_line}` : ''}`}`;
    return [
      `### Follow-up ${f.followup_id}: on ${where}, in "${f.inquiry}"`,
      ...(f.gone ? ['That note has since been taken out of the review, or written anew. As it read then:'] : []),
      ...(f.summary !== undefined ? [`The summary${f.note_author ? ` (by ${f.note_author})` : ''}:`, quoted(f.summary)] : []),
      ...(f.note !== undefined ? [`The note${f.note_author ? ` (by ${f.note_author})` : ''}:`, quoted(f.note)] : []),
      ...(f.code ? ['The code it is about:', fenced(f.code)] : []),
      ...f.earlier.flatMap((e) => [`Asked before:`, quoted(e.asked), ...(e.reply ? ['Replied:', quoted(e.reply)] : [])]),
      `${f.author ?? 'The user'} asks:`,
      quoted(f.asks),
    ].join('\n\n');
  }).join('\n\n');
}

/** What to do with follow-ups: reply, and keep waiting. */
const AFTER_FOLLOWUPS = 'Reply to each follow-up with reply_to_followups, in one call: the user sees each reply under the note. Answer what is asked; change code only when a follow-up asks for a change, and then say in the reply what you changed. Then call wait_for_review again: more follow-ups, and the review\'s answer, come that way.';
/** The same, on a host that runs tools as tasks: there the reply is the next wait. */
const AFTER_FOLLOWUPS_TASKS = 'Reply to each follow-up with reply_to_followups, in one call: the user sees each reply under the note. Answer what is asked; change code only when a follow-up asks for a change, and then say in the reply what you changed. On this host that call then waits, as a task, for what the user does next: more follow-ups, or the review\'s answer. Do not call wait_for_review besides.';
/** What an agent is told when a wait of its own runs on the review already. */
const WAIT_RUNS = 'A wait of yours runs on this review already, as a task: the host brings you the follow-ups the user asks, and the review\'s answer, when it ends. Do not call wait_for_review besides.';

/** The result of a wait that got its answer: as a task's, the follow-ups' reply is the next wait. */
function answered(page: Page | undefined, answer: Answer, asTask = false): ToolResult {
  const after = asTask ? AFTER_FOLLOWUPS_TASKS : AFTER_FOLLOWUPS;
  const link = page ? { link: page.tailnet ?? page.url } : {};
  const followups = answer.followups?.length ? followupsOf(answer.followups) : [];
  const asked = followups.length
    ? {
      text: `${followups.length === 1 ? 'A follow-up' : `${followups.length} follow-ups`} the user asked in the review:\n\n${followupsText(followups)}\n\n${after}`,
      fields: { followups, next: after },
    }
    : { text: '', fields: {} };
  const said = (first: string) => [first, asked.text].filter(Boolean).join('\n\n');
  if (answer.decision === 'asked') {
    const message = said('');
    return { content: [text(message)], structuredContent: { decision: 'asked', message, comments: [], ...link, ...asked.fields } };
  }
  if (answer.decision === 'approved') {
    const message = said('The reviewer approved this change with no comments.');
    return { content: [text(message)], structuredContent: { decision: 'approved', message, comments: [], ...link, ...asked.fields } };
  }
  const message = said(answer.markdown.trimEnd());
  return {
    content: [text(message)],
    structuredContent: {
      decision: 'commented', message, ...link,
      comments: answer.comments.map((c) => ({
        path: c.anchor.path, line: c.anchor.line, ...(c.anchor.endLine ? { end_line: c.anchor.endLine } : {}), side: c.anchor.side, body: c.body, quote: c.quote,
        // The reviewer's own carry their name too; it is worth saying only for somebody else's.
        ...(c.origin && c.author ? { author: c.author } : {}),
      })),
      ...asked.fields,
    },
  };
}

const answeredAsTask = (page: Page | undefined, answer: Answer) => answered(page, answer, true);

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
  const tasks = options.tasks ?? waitTasks({ env, answered: answeredAsTask, unanswered, failed });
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
        // This agent takes follow-ups: from now on the page offers them.
        op: 'review', dir: resolvePath(cwd, directory ?? '.'), wait: false, followups: true,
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
    // One wait of this host's on a review at a time: two would each be given the same follow-ups.
    if (tasks.running(id)) return { content: [text(WAIT_RUNS)], structuredContent: { decision: 'none', message: WAIT_RUNS, comments: [] } };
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
   * A tool's call that becomes the wait, on a host that runs tools as tasks: what the tool did is
   * said again when the wait ends, as the host shows the agent nothing of the call till then.
   */
  const thenWait = async (id: string, done: string, fields: Record<string, unknown>): Promise<ToolResult> => {
    try {
      const task = await tasks.start(id, undefined, (result) => {
        const ended = result.structuredContent as { message: string };
        const message = `${done}\n\nWhat the user did after that:\n\n${ended.message || 'They asked nothing.'}`;
        return { ...result, content: [text(message)], structuredContent: { ...fields, ...(result.structuredContent as Record<string, unknown>), message } };
      });
      return { resultType: 'task', ...task } as unknown as ToolResult;
    } catch (err) {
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

  const describeReview = async ({ review_id: id }: z.infer<typeof DescribeInput>): Promise<ToolResult> => {
    try {
      const said = await describe(id, env);
      const { base, head, inquiries } = said.change;
      const all = [...said.change.files].sort((a, b) => Number(!!a.skipped) - Number(!!b.skipped) || b.additions + b.deletions - (a.additions + a.deletions));
      const files = all.slice(0, DESCRIBE_FILES);
      const lines = [
        `The review of "${said.title}" compares ${head} against ${base}: ${all.length} file${all.length === 1 ? '' : 's'}.`,
        ...files.map((f) => `${f.path} (${f.status}, +${f.additions} -${f.deletions}${f.skipped ? ', skipped by a rule' : ''})${f.units.length ? `: ${f.units.map((u) => `${u.name}${u.lines ? ` ${u.lines[0]}-${u.lines[1]}` : ' (removed)'}`).join(', ')}` : ''}${f.added?.length ? `; adds ${Ranges(f.added)}` : ''}${f.removed?.length ? `; removes ${Ranges(f.removed)}` : ''}`),
        ...(all.length > files.length ? [`And ${all.length - files.length} more files, each smaller than these.`] : []),
        ...(inquiries.length ? [`Lines of inquiry already written, in the outline's order: ${inquiries.map((q) => `"${q.title}" by ${q.author} (id ${q.id})`).join(', ')}.`] : []),
        `It opens in the ${said.change.focus.view} view (${said.change.focus.by === 'agent' ? 'asked for by an agent' : 'the user\'s settings'})${said.change.focus.folds ? `, with ${said.change.focus.folds} run${said.change.focus.folds === 1 ? '' : 's'} folded` : ''}.`,
      ];
      return {
        content: [text(lines.join('\n'))],
        structuredContent: {
          title: said.title, base, head, files: files.map((f) => ({ ...f, ...(f.skipped ? { skipped: true } : {}) })),
          ...(all.length > files.length ? { more_files: all.length - files.length } : {}), inquiries, focus: said.change.focus, link: said.tailnet ?? said.url,
        },
      };
    } catch (err) {
      return failed(err);
    }
  };

  const focusReview = async ({ review_id: id, folds }: z.infer<typeof FocusInput>): Promise<ToolResult> => {
    try {
      const said = await focusOn(id, {
        author: WHO,
        folds: folds.map((f) => ({ path: f.path, side: f.side, line: f.line, ...(f.end_line !== undefined ? { endLine: f.end_line } : {}), why: f.why })),
      }, env);
      const link = said.tailnet ?? said.url;
      const n = said.folds.length;
      const lines = said.folds.reduce((sum, f) => sum + (f.endLine ?? f.line) - f.line + 1, 0);
      const message = n
        ? `${n} run${n === 1 ? '' : 's'} of changed lines (${lines} line${lines === 1 ? '' : 's'}) ${n === 1 ? 'is' : 'are'} folded in the review of "${said.title}". In the Focus view each shows as one row saying why, which the user can open; they are not counted as read. This replaces any folded before.`
        : `Nothing is folded in the review of "${said.title}" now.`;
      return { content: [text(message)], structuredContent: { folds: n, lines, link, message } };
    } catch (err) {
      return failed(err);
    }
  };

  const configureReview = async ({ review_id: id, view }: z.infer<typeof ConfigureInput>): Promise<ToolResult> => {
    try {
      const said = await showAs(id, view, env);
      const link = said.tailnet ?? said.url;
      const message = `The review of "${said.title}" now shows the ${said.shown} view, on every page open on it. The user can choose another there, and theirs stands until you ask again.`;
      return { content: [text(message)], structuredContent: { view: said.shown, link, message } };
    } catch (err) {
      return failed(err);
    }
  };

  const checkDiagrams = async ({ diagrams }: z.infer<typeof CheckInput>): Promise<ToolResult> => {
    // A diagram given with its fence is checked as what is inside it.
    const results: Array<z.infer<typeof Checked>['diagrams'][number]> = diagrams.map((source) => {
      const d = checkDiagram(source.replace(/^\s*```mermaid[^\n]*\n/, '').replace(/\n```\s*$/, ''));
      return 'error' in d ? { drawn: false, error: d.error } : { drawn: true, ...d };
    });
    const lines = results.map((r, i) => `${i + 1}. ${r.drawn ? `Drawn: a ${r.kind}, ${r.width} by ${r.height} pixels.` : `Not drawn. ${r.error}`}`);
    const bad = results.filter((r) => !r.drawn).length;
    const message = [bad ? `${bad} of ${results.length} could not be drawn: fix ${bad === 1 ? 'it' : 'them'} before add_inquiry, which refuses a summary with a diagram that cannot be drawn.` : `All ${results.length} can be drawn.`, ...lines].join('\n');
    return { content: [text(message)], structuredContent: { diagrams: results, message } };
  };

  const addInquiry = async ({ review_id: id, title, summary, numbered, stops }: z.infer<typeof InquiryInput>, ctx: ServerContext): Promise<ToolResult | InputRequiredResult> => {
    const onTasks = asTasks && takesTasks(ctx);
    // The call will be the wait: the host shows the link first, as it would before one, and calls again.
    const showing = onTasks && !tasks.running(id) ? showLink(id, ctx) : undefined;
    if (showing) return showing;
    try {
      const said = await inquire(id, {
        title, summary, ...(numbered ? { numbered } : {}), author: WHO,
        stops: stops.map((s) => ({ path: s.path, ...(s.line !== undefined ? { line: s.line } : {}), ...(s.end_line !== undefined ? { endLine: s.end_line } : {}), body: s.note })),
      }, env);
      const link = said.tailnet ?? said.url;
      const n = said.inquiry.stops.length;
      const fields = { inquiry_id: said.inquiry.id, title: said.inquiry.title, stops: n, link };
      const written = `"${said.inquiry.title}" is in the review of "${said.title}" as a line of inquiry with ${n} stop${n === 1 ? '' : 's'}.`;
      // On a host that runs tools as tasks, no agent can be relied on to start a wait after it explains
      // (one told there was nothing to wait for started none): the call is the wait.
      if (onTasks && !tasks.running(id)) return thenWait(id, written, fields);
      const followups = onTasks
        ? `It explains and asks nothing of them. ${WAIT_RUNS}`
        : 'It explains and asks nothing of them: there is no answer to wait for. They may ask follow-ups under its notes, though: when they say they have, call wait_for_review, which brings them.';
      const message = `${written} Tell the user it is there to walk, under "Lines of inquiry" in the outline of the review's page: ${link}. ${followups}`;
      return { content: [text(message)], structuredContent: { ...fields, message } };
    } catch (err) {
      return failed(err);
    }
  };

  /** Lines of inquiry taken out, or put in an order: what the review has now, said. */
  const changeInquiries = (how: 'remove' | 'order') => async ({ review_id: id, inquiry_ids: ids }: z.infer<typeof InquiriesInput>): Promise<ToolResult> => {
    try {
      const said = await (how === 'remove' ? removeInquiries : orderInquiries)(id, ids, env);
      const link = said.tailnet ?? said.url;
      const list = said.inquiries.map((q) => ({ id: q.id, title: q.title }));
      const now = list.length ? `It has ${list.length === 1 ? 'one line' : `${list.length} lines`} of inquiry now, in this order: ${list.map((q, i) => `${i + 1}. "${q.title}" (id ${q.id})`).join('; ')}.` : 'It has no line of inquiry now.';
      const done = how === 'remove' ? `Took ${ids.length === 1 ? 'one line' : `${ids.length} lines`} of inquiry out of the review of "${said.title}".` : `Put the lines of inquiry of the review of "${said.title}" in order.`;
      const message = `${done} ${now} Pages open on it show this within seconds.`;
      return { content: [text(message)], structuredContent: { inquiries: list, link, message } };
    } catch (err) {
      return failed(err);
    }
  };
  const removeInquiry = changeInquiries('remove');
  const orderInquiry = changeInquiries('order');

  const replyToFollowups = async ({ review_id: id, replies }: z.infer<typeof ReplyInput>, ctx: ServerContext): Promise<ToolResult> => {
    const onTasks = asTasks && takesTasks(ctx);
    try {
      const said = await replyTo(id, replies.map((r) => ({ id: r.followup_id, body: r.reply })), env);
      const link = said.tailnet ?? said.url;
      const followups = followupsOf(said.asked);
      const n = replies.length;
      const written = `${n === 1 ? 'Your reply is' : `Your ${n} replies are`} under ${n === 1 ? 'its follow-up' : 'their follow-ups'} in the review of "${said.title}": pages open on it show ${n === 1 ? 'it' : 'them'} within seconds.`;
      // On a host that runs tools as tasks, with nothing more to reply to, the call is the next wait.
      if (onTasks && !followups.length && !tasks.running(id)) return thenWait(id, written, { replied: n, followups: [], link, next: 'Do what the user asked, as the result says.' });
      const next = followups.length
        ? (onTasks ? AFTER_FOLLOWUPS_TASKS : AFTER_FOLLOWUPS)
        : onTasks ? WAIT_RUNS : 'Call wait_for_review again: more follow-ups, and the review\'s answer, come that way.';
      const message = [
        written,
        ...(followups.length ? [`The user asked ${followups.length === 1 ? 'a follow-up' : `${followups.length} follow-ups`} meanwhile, yours now:`, followupsText(followups)] : []),
        next,
      ].join('\n\n');
      return { content: [text(message)], structuredContent: { replied: n, followups, link, message, next } };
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
      'It also returns follow-ups: questions or remarks the user writes under notes (yours, or their own) and under a line of inquiry\'s summary, each with the note and what was said under it before. They come with an answer, or alone (decision "asked"). Reply to each with reply_to_followups, then call this again.',
    ].join(' '),
    inputSchema: WaitInput,
    outputSchema: Answered,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, waitForReview);
  server.registerTool('reply_to_followups', {
    title: 'Reply to follow-ups',
    description: [
      'Replies to follow-ups that wait_for_review gave: questions or remarks the user wrote under notes in a review, or under a line of inquiry\'s summary. Each reply, in Markdown, shows under its follow-up, and the user may ask again under it.',
      'Reply to every follow-up you were given, in one call when you can. Answer what is asked. Change code only when a follow-up asks for a change, and then say in the reply what you changed and where.',
      'A follow-up the user has taken away, one never asked, or one with a reply already refuses the whole call, by id, and nothing is written; so does a reply with a mermaid diagram that cannot be drawn (check_diagram checks first).',
      'The result carries the follow-ups the user asked while you worked: reply to those too. Then call wait_for_review again.',
      ...(asTasks ? ['On a host that runs tools as tasks, with nothing more to reply to, the call is that wait: it comes back at once as a task, which ends with what the user does next. Do not call wait_for_review besides.'] : []),
    ].join(' '),
    inputSchema: ReplyInput,
    outputSchema: Replied,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, replyToFollowups);

  server.registerTool('describe_review', {
    title: 'What a review holds',
    description: [
      'Says what a review that open_review opened holds: what it compares, its files, and for each file the changed declarations with their lines in the file as it stands.',
      'Call it before add_inquiry, to write about the change the user sees and to point at lines that are there. It reads the checkout again each time, so call it again after you change code.',
    ].join(' '),
    inputSchema: DescribeInput,
    outputSchema: DescribedOut,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, describeReview);
  server.registerTool('add_inquiry', {
    title: 'Explain the change as a line of inquiry',
    description: [
      'Writes an explanation into a review that open_review opened, for the user to walk there: a question, its answer in a summary written in Markdown, and the places in the code that show it, each with a note. The summary opens the walk, in a panel of its own beside the code: put there what no one place in the code shows (the shape of the whole, how the pieces fit, what to look out for). Use it when the user asks how something works in a change, or to guide them through your own work before they review it.',
      'Read the code first, and give real paths and line numbers of the checkout as it stands: a stop whose file or lines are not there is refused, and the result says which. So is a summary with a mermaid diagram that cannot be drawn: check_diagram checks diagrams first, for less than a refused call costs.',
      'A stop with no line is a note about that file as a whole. Stops are read in the order given; set numbered when they are steps that build on each other, so each note shows its number. Writing one of the same title again replaces it.',
      'This explains; it is not a review comment and asks nothing of the user. Do not wait for an answer to it. The user may ask follow-ups under its notes and its summary: they come through wait_for_review.',
      ...(asTasks ? ['On a host that runs tools as tasks, the call is that wait: it comes back at once as a task, which ends with the follow-ups the user asks or the review\'s answer. Tell the user the line of inquiry is there to walk, under "Lines of inquiry" in the review\'s outline, and do not call wait_for_review besides.'] : []),
    ].join(' '),
    inputSchema: InquiryInput,
    outputSchema: Inquired,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, addInquiry);

  server.registerTool('remove_inquiry', {
    title: 'Take lines of inquiry out of a review',
    description: [
      'Takes lines of inquiry out of a review that open_review opened, by their ids (add_inquiry returns one; describe_review lists them all), with every note in them. Use it for one that no longer holds, or that the user asks to be rid of.',
      'An id the review does not have refuses the whole call, naming it and the ids there are, and nothing is taken out. To change a line of inquiry, write it again with add_inquiry under the same title instead: it keeps its place.',
    ].join(' '),
    inputSchema: InquiriesInput,
    outputSchema: InquiriesOut,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, removeInquiry);
  server.registerTool('order_inquiries', {
    title: 'Put lines of inquiry in order',
    description: [
      'Sets the order in which a review that open_review opened lists its lines of inquiry in its outline, by their ids (describe_review lists them, in the order they are in now). Those named come first, in the order given; any not named follow, as they were. A new line of inquiry goes last, and one written again keeps its place.',
      'An id the review does not have, or one named twice, refuses the whole call, and nothing moves.',
    ].join(' '),
    inputSchema: InquiriesInput,
    outputSchema: InquiriesOut,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, orderInquiry);

  server.registerTool('check_diagram', {
    title: 'Check Mermaid diagrams',
    description: [
      'Checks that Mermaid diagrams can be drawn, as a review draws a ```mermaid code block in a line of inquiry\'s summary, without writing anything: for each, its kind and size, or why it cannot be drawn (where it does not parse, with a caret under the place). Every kind Mermaid has is drawn.',
      'Call it with the diagrams of a summary before add_inquiry, which refuses a summary with a diagram that cannot be drawn. It needs no review.',
    ].join(' '),
    inputSchema: CheckInput,
    outputSchema: Checked,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, checkDiagrams);

  server.registerTool('focus_review', {
    title: 'Fold what needs no reading',
    description: [
      'Folds runs of changed lines away in a review that open_review opened, so the user reads what carries meaning: the Focus view, which a review opens in unless the user chose otherwise, shows each run as one row saying why, that they can open.',
      'Fold what you are sure is mechanical: imports, a rename repeated at each call, the same edit across many places once one is shown, regenerated tables. Leave anything that decides behaviour, and leave one example of a repeated change unfolded.',
      'Call describe_review first: it lists the lines each file adds and removes, which are what a fold can take. A fold is refused, by name, when its lines are not changed lines, when a note or comment is on them, or when folds would take every changed line of a file. Folded lines are never counted as read.',
      'Each call replaces the folds before it; an empty list unfolds everything.',
    ].join(' '),
    inputSchema: FocusInput,
    outputSchema: Focused,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, focusReview);
  server.registerTool('configure_review', {
    title: 'Choose how the review is shown',
    description: [
      'Sets the view a review that open_review opened shows, on every page open on it: focus (the changes, with what you folded with focus_review as one row each), diff (every changed line) or file (every line of each file).',
      'It takes the place of the user\'s own setting and of what the page showed. The user can still choose another view in the page, and theirs stands until you call this again, so call it only when the user asks, or when a view clearly serves what you are showing them.',
    ].join(' '),
    inputSchema: ConfigureInput,
    outputSchema: Configured,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, configureReview);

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
    if (name === 'describe_review') {
      const args = DescribeInput.safeParse(given);
      return args.success ? describeReview(args.data) : refused(name, args.error);
    }
    if (name === 'focus_review') {
      const args = FocusInput.safeParse(given);
      return args.success ? focusReview(args.data) : refused(name, args.error);
    }
    if (name === 'configure_review') {
      const args = ConfigureInput.safeParse(given);
      return args.success ? configureReview(args.data) : refused(name, args.error);
    }
    if (name === 'check_diagram') {
      const args = CheckInput.safeParse(given);
      return args.success ? checkDiagrams(args.data) : refused(name, args.error);
    }
    if (name === 'remove_inquiry' || name === 'order_inquiries') {
      const args = InquiriesInput.safeParse(given);
      return args.success ? (name === 'remove_inquiry' ? removeInquiry : orderInquiry)(args.data) : refused(name, args.error);
    }
    if (name === 'add_inquiry') {
      const args = InquiryInput.safeParse(given);
      return args.success ? addInquiry(args.data, ctx) : refused(name, args.error);
    }
    if (name === 'reply_to_followups') {
      const args = ReplyInput.safeParse(given);
      return args.success ? replyToFollowups(args.data, ctx) : refused(name, args.error);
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
    const tasks = options.tasks ?? waitTasks({ env, answered: answeredAsTask, unanswered, failed });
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
