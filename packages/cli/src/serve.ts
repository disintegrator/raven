// A standalone host: the review app in a plain browser page, talking to the engine over HTTP. It
// needs no Paseo; `raven review` and `raven serve` both run it.
//
// The server can start language servers and write attributes files, so it answers only its own page:
//   - The page opens only from a link that carries a key made for this run. Every call the page makes
//     sends the key in a header, which another site's page cannot do.
//   - A request must name this server by an address it was given out under (the Host header), and a
//     request from a page must come from the same address (the Origin header). That stops a hostile
//     site that points its own name at this machine.
//   - It listens on this machine only. Reaching it from elsewhere is done by publishing it (publish.ts).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { handlers, ReviewEngine, type EngineOptions } from '@raven/core';
import { methods, type ChangeSetSummary, type Comment, type MethodName } from '@raven/protocol';

export interface ServeOptions {
  dir: string;
  base?: string;
  /** Why that base, for the review to say. */
  baseReason?: string;
  head?: string;
  title?: string;
  /** The name the review is saved under (see reviewIdFor). */
  reviewId?: string;
  pullRequest?: number;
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

/** How a waited-for review was answered. */
export type Answer =
  | { decision: 'commented'; markdown: string; comments: Comment[] }
  | { decision: 'approved' };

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
  /** Resolves when the reviewer answers. Never settles when nobody is waiting. */
  answer: Promise<Answer>;
  close(): Promise<void>;
}

/** Larger than any call the page makes; a body past this is not read. */
const MAX_BODY_BYTES = 1024 * 1024;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'That request is too large.');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'That request is not JSON.');
  }
}

function send(res: ServerResponse, status: number, value: unknown, type = 'application/json', headers: Record<string, string> = {}) {
  res.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    // The link carries the key: it must not travel to a site the review links to.
    'referrer-policy': 'no-referrer',
    ...headers,
  });
  res.end(type === 'application/json' ? JSON.stringify(value) : String(value));
}

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function serve(opts: ServeOptions): Promise<Served> {
  const engine = new ReviewEngine(opts.engine);
  const table = handlers(engine);
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./web/main.ts', import.meta.url))],
    bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, write: false, logLevel: 'silent',
  });
  const js = bundle.outputFiles[0]!.text.replace(/<\/script/gi, '<\\/script');
  const token = randomBytes(24).toString('base64url');
  const config = JSON.stringify({ dir: opts.dir, token, waiting: opts.waiting ?? null }).replace(/</g, '\\u003c');
  /** The page. Its scripts run only with the nonce of the response they came in. */
  const page = (nonce: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${(opts.title ?? 'Raven').replace(/[<&]/g, '')}</title>
<style nonce="${nonce}">html,body{margin:0;height:100%;background:#181B1A}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script nonce="${nonce}">window.__REVIEW__=${config}</script><script nonce="${nonce}">${js}</script></body></html>`;

  const hosts = new Set<string>();
  let answered = false;
  /** An answer is on its way: a second one, pressed at the same moment, is refused. */
  let answering = false;
  /** Settles once the page has been told its answer arrived, so closing does not cut that short. */
  let lastWords: Promise<void> = Promise.resolve();
  let settle!: (answer: Answer) => void;
  const answer = new Promise<Answer>((resolve) => (settle = resolve));

  const open = (scope: unknown) => engine.open({
    dir: opts.dir,
    ...(opts.base ? { base: opts.base, baseReason: opts.baseReason ?? 'the base given with --base' } : {}),
    head: opts.head ?? (scope === 'committed' ? 'HEAD' : 'WORKTREE'),
    ...(opts.reviewId ? { reviewId: opts.reviewId } : {}),
  });

  const server = createServer(async (req, res) => {
    try {
      // Named by an address this server was given out under, and asked from a page at one of them.
      const host = (req.headers.host ?? '').toLowerCase();
      if (!hosts.has(host)) throw new HttpError(403, 'This review is not served under that address.');
      const origin = req.headers.origin;
      if (origin !== undefined) {
        let from = '';
        try {
          from = new URL(origin).host.toLowerCase();
        } catch {
          // "null", or not an address: refused below.
        }
        if (!hosts.has(from)) throw new HttpError(403, 'This review does not answer other sites.');
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/favicon.ico') return void res.writeHead(204).end();
      if (req.method === 'GET' && url.pathname === '/') {
        if (!same(url.searchParams.get('t') ?? '', token)) {
          return send(res, 403, 'This page opens from the link that the raven command printed. Run the command again for a new link.\n', 'text/plain');
        }
        const nonce = randomBytes(16).toString('base64');
        return send(res, 200, page(nonce), 'text/html', {
          'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          'x-frame-options': 'DENY',
        });
      }
      if (req.method !== 'POST' || !url.pathname.startsWith('/api/')) throw new HttpError(404, 'Not found.');
      const given = req.headers['x-raven-token'];
      if (typeof given !== 'string' || !same(given, token)) throw new HttpError(401, 'This call does not carry the key of this review.');
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Calls are JSON.');
      if (answered) throw new HttpError(410, 'This review has been answered and is closed.');
      const input = (await body(req)) as Record<string, unknown>;

      if (url.pathname === '/api/open') {
        const summary = await open(input.scope);
        return send(res, 200, {
          ...summary,
          title: opts.title ?? `${summary.worktree ? 'Working tree' : summary.head} against ${summary.baseRef}`,
          ...(opts.pullRequest ? { pullRequest: opts.pullRequest } : {}),
        });
      }
      if (url.pathname === '/api/send' || url.pathname === '/api/approve') {
        if (!opts.waiting) throw new HttpError(409, 'Nobody is waiting on this review. Copy the comments as Markdown instead.');
        if (answering) throw new HttpError(409, 'This review is being answered already.');
        answering = true;
        try {
          const changeSetId = String(input.changeSetId ?? '');
          const { markdown, comments } = await engine.feedback(changeSetId);
          const approve = url.pathname === '/api/approve';
          if (approve && comments.length) throw new HttpError(400, 'There are comments that have not been sent. Send them, or remove them, to approve with none.');
          if (!approve && !comments.length) throw new HttpError(400, 'There are no comments to send.');
          if (!approve) await engine.markSent(changeSetId, comments.map((c) => c.id), 'command');
          answered = true;
          lastWords = new Promise<void>((resolve) => res.once('finish', () => resolve()));
          send(res, 200, approve ? {} : { sent: comments.length });
          return settle(approve ? { decision: 'approved' } : { decision: 'commented', markdown, comments });
        } finally {
          answering = false;
        }
      }
      const name = url.pathname.replace(/^\/api\/rpc\//, '') as MethodName;
      if (!(name in methods)) throw new HttpError(404, `Unknown method ${name}.`);
      // Calls that name a folder are about this review's repository, whatever they say.
      const parsed = methods[name].input.safeParse('dir' in input ? { ...input, dir: opts.dir } : input);
      if (!parsed.success) throw new HttpError(400, parsed.error.message);
      const call = table[name] as (i: unknown) => Promise<unknown>;
      return send(res, 200, await call(parsed.data));
    } catch (err) {
      if (res.headersSent) return;
      const status = err instanceof HttpError ? err.status : 500;
      return send(res, status, { error: err instanceof Error ? err.message : String(err) });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;
  for (const name of [opts.host, '127.0.0.1', 'localhost', '[::1]']) hosts.add(`${name}:${port}`.toLowerCase());

  // Read ahead: the page then opens at once, and language servers are loading before the first click.
  const opened = open(undefined).then(async (summary) => {
    void engine.lspStatus(summary.id, true).catch(() => {});
    return summary;
  }, () => undefined);

  const key = `?t=${token}`;
  return {
    url: `http://${opts.host}:${port}/${key}`,
    port,
    key,
    allowHost: (host) => void hosts.add(host.toLowerCase()),
    opened,
    answer,
    close: async () => {
      await opened;
      // The page is told that its answer arrived before the connection it came on is closed.
      await Promise.race([lastWords, new Promise<void>((resolve) => setTimeout(resolve, 1000).unref())]);
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // A browser keeps its connection open for more; there will be none.
      server.closeAllConnections();
      await closed;
      await engine.dispose();
    },
  };
}
