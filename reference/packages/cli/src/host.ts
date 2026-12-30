// `raven host`: one review inside another program's window. That program (Pi Roam's Raven pane) starts
// this one in a checkout, asks over standard input and output, one line of JSON a message, and ends
// it: docs/host.md has the protocol, decision 0027 the reasons.
//
// It is a program in the foreground and nothing more. It opens no port or socket, starts no background
// process, and its language servers stay in its process group, so whoever started it can end all of it
// by ending the group, also when this program had no chance to. It ends by itself when its input does.
//
// The review is the same ReviewSession the pages of raven review are served from, asked in place of
// HTTP; the page is the same page, which reaches this program through the one that hosts it
// (web/hosted.ts). Standard output is the protocol's own: nothing else here writes to it.
import { ReviewEngine, targetFor, type EngineOptions } from '@raven/core';
import { methods, ShownAs } from '@raven/protocol';
import { randomBytes } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';
import { z } from 'zod';
import { diagramCheck } from './agent.ts';
import { pageHtml, pageScript } from './front.ts';
import { Proposals } from './proposals.ts';
import { ReviewSession } from './session.ts';

export const HOST_VERSION = 1;
/** A request of more bytes than this is not read: as much as the pages of raven review may post. */
const MAX_REQUEST = 1024 * 1024;
/** An answer larger than this is refused rather than sent. */
const MAX_ANSWER = 64 * 1024 * 1024;
/** Requests worked on at once. */
const MAX_CALLS = 64;
/** When the input ends, what was asked before has this long to be answered. */
const LAST_CALLS_MS = 500;
/** Ending takes no longer than this: past it, what is left is ended with the program. */
const END_MS = 5000;
/** Who writes what an agent asks for. */
const WHO = 'An agent';

export interface HostOptions {
  /** The folder whose review this is: where the program was started. */
  cwd?: string;
  engine?: EngineOptions;
  input?: Readable;
  output?: Writable;
  /** What goes wrong and has no request to be the answer of. */
  log?(line: string): void;
}

const Request = z.object({ id: z.number().int().positive(), method: z.string().max(64), input: z.record(z.string(), z.unknown()).default({}) });
const None = z.object({});
const ChangeSet = z.string().min(1).max(200);
const Ids = z.array(z.string().min(1).max(200)).min(1).max(200);

/** The methods a request can name, each with what it takes. A request names no folder: the review is this one. */
function calls(options: HostOptions) {
  const engine = new ReviewEngine({ ...options.engine, lsp: { ...options.engine?.lsp, inheritGroup: true } });
  let reviewing: Promise<{ session: ReviewSession; proposals: Proposals }> | undefined;
  /** The review, begun when something first needs it. A folder it cannot be begun in is said each time, and tried again. */
  const review = () => (reviewing ??= (async () => {
    const target = await targetFor(options.cwd ?? process.cwd(), options.engine?.gh ? { gh: options.engine.gh } : {});
    const session = new ReviewSession({ target, engine, base: '' });
    return { session, proposals: new Proposals(engine) };
  })().catch((err: unknown) => {
    reviewing = undefined;
    throw err;
  }));
  const session = async () => (await review()).session;
  const proposals = async () => (await review()).proposals;

  const call = <I extends z.ZodType>(input: I, run: (input: z.output<I>) => unknown) => async (given: unknown): Promise<unknown> => {
    const parsed = input.safeParse(given);
    if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
    return run(parsed.data);
  };
  const table = {
    hello: call(None, () => ({ version: HOST_VERSION })),
    // ---- the page
    frame: call(None, async () => ({ html: await framePage() })),
    open: call(z.object({ scope: z.enum(['all', 'committed']).default('all') }), async ({ scope }) => (await session()).openPage(scope)),
    rpc: call(z.object({ method: z.string().max(64), input: z.record(z.string(), z.unknown()) }), async ({ method, input }) => {
      // The page opens the one change there is, with `open`: this method would open any folder's.
      if (method === 'changeset.open') throw new Error('This program has one review: open it with "open".');
      return (await session()).rpc(method, input);
    }),
    share: call(z.object({ changeSetId: ChangeSet }), async ({ changeSetId }) => (await session()).share(changeSetId)),
    // ---- the reviewer's answer
    prepare: call(z.object({ decision: z.enum(['commented', 'approved', 'asked']), changeSetId: ChangeSet, ids: Ids.optional() }), async (input) => (await proposals()).prepare(input)),
    ack: call(z.object({ ticket: z.string().min(1).max(128) }), async ({ ticket }) => (await proposals()).ack(ticket)),
    // ---- what an agent asks
    describe: call(None, async () => (await session()).describe()),
    inquiry: call(methods['notes.put'].input.omit({ changeSetId: true, author: true }), async ({ title, summary, numbered, stops }) => (await session()).putInquiry({
      title, summary, author: WHO, ...(numbered ? { numbered } : {}),
      stops: stops.map((s) => ({ path: s.path, body: s.body, ...(s.line !== undefined ? { line: s.line } : {}), ...(s.endLine !== undefined ? { endLine: s.endLine } : {}) })),
    })),
    remove: call(z.object({ ids: Ids }), async ({ ids }) => (await session()).removeInquiries(ids)),
    order: call(z.object({ ids: Ids }), async ({ ids }) => (await session()).orderInquiries(ids)),
    focus: call(methods['focus.put'].input.omit({ changeSetId: true, author: true }), async ({ folds }) => (await session()).putFocus({
      author: WHO, folds: folds.map((f) => ({ path: f.path, side: f.side, line: f.line, why: f.why, ...(f.endLine !== undefined ? { endLine: f.endLine } : {}) })),
    })),
    view: call(z.object({ shown: ShownAs }), async ({ shown }) => ({ shown: await (await session()).setView(shown) })),
    reply: call(z.object({ replies: z.array(z.object({ id: z.string().min(1).max(200), body: z.string().trim().min(1).max(12_000) })).min(1).max(100) }), async ({ replies }) => {
      // Only these are replied to. What was asked meanwhile is the reviewer's to send, as it always is here.
      await engine.replyFollowups(await (await session()).changeSetWith(replies.map((r) => r.id)), replies, WHO);
      return { replied: replies.length };
    }),
    diagram: call(z.object({ source: z.string().min(1).max(50_000) }), ({ source }) => diagramCheck(source)),
  };
  return { table, end: () => engine.dispose() };
}

/**
 * The review's page, to be shown in a frame of the host's page. It holds no address and no key: it
 * reaches the review through a port the page around it hands over (web/hosted.ts). It says itself
 * that it may load and call nothing, whatever it is served with.
 */
async function framePage(): Promise<string> {
  const nonce = randomBytes(16).toString('base64');
  const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'`;
  return pageHtml(await pageScript(), { hosted: true }, 'Raven', nonce, policy);
}

/** Serves the review of a folder until the input ends or a signal says so. Resolves when everything it started has ended, or has had its time. */
export function runHost(options: HostOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const log = options.log ?? ((line: string) => void process.stderr.write(`raven host: ${line}\n`));
  const { table, end } = calls(options);
  const running = new Set<Promise<void>>();
  let written: Promise<void> = Promise.resolve();

  const answer = (id: number, what: { result: unknown } | { error: string }) => {
    let line = JSON.stringify({ id, ...('result' in what ? { result: what.result ?? null } : what) });
    if (Buffer.byteLength(line) > MAX_ANSWER) line = JSON.stringify({ id, error: 'The answer is too large to send.' });
    written = new Promise((resolve) => output.write(`${line}\n`, () => resolve()));
  };
  const work = async (id: number, method: string, given: unknown) => {
    try {
      if (!Object.hasOwn(table, method)) throw new Error(`Unknown method ${method}.`);
      answer(id, { result: await table[method as keyof typeof table](given) });
    } catch (err) {
      answer(id, { error: err instanceof Error ? err.message : String(err) });
    }
  };
  /** Refuses what is not taken. Whoever asked is told when its id can be read, whatever else is wrong with it. */
  const refuse = (id: unknown, why: string) => {
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) answer(id, { error: why });
    else log(why);
  };
  const idIn = (line: string) => Number(/^\s*\{\s*"id"\s*:\s*(\d{1,15})\s*[,}]/.exec(line.slice(0, 200))?.[1]);
  const take = (line: string) => {
    let given: unknown;
    try {
      given = JSON.parse(line);
    } catch {
      return refuse(idIn(line), 'That request is not JSON.');
    }
    const request = Request.safeParse(given);
    if (!request.success) return refuse((given as { id?: unknown } | null)?.id, `That is not a request: ${z.prettifyError(request.error)}`);
    const { id, method, input: about } = request.data;
    if (running.size >= MAX_CALLS) return answer(id, { error: 'Too much is asked at once. Ask again.' });
    const one = work(id, method, about).finally(() => running.delete(one));
    running.add(one);
  };

  return new Promise((resolve) => {
    let ending = false;
    let pending: Buffer[] = [];
    let size = 0;
    /** Reading past a line that was too long, to its end. */
    let skipping = false;
    /** Bytes are kept until their line has ended, and read as text only then: a character may come in two pieces. */
    const hear = (chunk: Buffer) => {
      for (let from = 0; from < chunk.length; ) {
        const at = chunk.indexOf(0x0a, from);
        const part = chunk.subarray(from, at < 0 ? chunk.length : at);
        from += part.length + 1;
        if (!skipping) {
          pending.push(part);
          size += part.length;
        }
        if (size > MAX_REQUEST) {
          refuse(idIn(Buffer.concat(pending).toString('utf8', 0, 200)), 'That request is too large.');
          pending = [];
          size = 0;
          skipping = true;
        }
        if (at < 0) return;
        const line = Buffer.concat(pending).toString('utf8');
        pending = [];
        size = 0;
        skipping = false;
        if (line.trim()) take(line);
      }
    };
    const finish = (lastCalls: boolean) => {
      if (ending) return;
      ending = true;
      input.off('data', hear);
      const within = (ms: number, what: Promise<unknown>) => Promise.race([what, new Promise<void>((r) => setTimeout(r, ms))]);
      void (async () => {
        if (lastCalls) await within(LAST_CALLS_MS, Promise.all(running));
        await within(END_MS, end().catch((err: unknown) => log(err instanceof Error ? err.message : String(err))));
        await within(LAST_CALLS_MS, written);
        for (const [signal, stop] of signals) process.off(signal, stop);
        resolve();
      })();
    };
    const signals = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map((signal) => [signal, () => finish(false)] as const);
    for (const [signal, stop] of signals) process.on(signal, stop);
    input.on('data', hear);
    input.once('end', () => finish(true));
    input.once('close', () => finish(true));
    input.once('error', () => finish(false));
    // Nobody reads the answers any more.
    output.on('error', () => finish(false));
  });
}
