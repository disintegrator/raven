// The door of the standalone host: one HTTP server on this machine that answers only under the
// addresses it was given out under, and only pages that came from itself. What lies behind it is a
// review (session.ts), or several, each with its own key.
//
//   - A request must name this server by an address it was given out under (the Host header), and a
//     request from a page must come from the same address (the Origin header). That stops a hostile
//     site that points its own name at this machine.
//   - It listens on this machine only. Reaching it from elsewhere is done by publishing it (publish.ts).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/** Larger than any call the page makes; a body past this is not read. */
const MAX_BODY_BYTES = 1024 * 1024;

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The JSON a call was posted with. */
export async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'That request is too large.');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'That request is not JSON.');
  }
}

export function send(res: ServerResponse, status: number, value: unknown, type = 'application/json', headers: Record<string, string> = {}) {
  res.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    // A review's link carries its key: it must not travel to a site the review links to.
    'referrer-policy': 'no-referrer',
    ...headers,
  });
  res.end(type === 'application/json' ? JSON.stringify(value) : String(value));
}

let bundled: Promise<string> | undefined;
/** The review app for a browser, built once for the life of the process. */
export function pageScript(): Promise<string> {
  return (bundled ??= build({
    entryPoints: [fileURLToPath(new URL('./web/main.ts', import.meta.url))],
    bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, write: false, logLevel: 'silent',
  }).then((out) => out.outputFiles[0]!.text.replace(/<\/script/gi, '<\\/script')));
}

/** A review's page: the app, and what it needs to know to call back. Its scripts run only with the nonce of the response. */
export function pageHtml(script: string, config: unknown, title: string, nonce: string): string {
  const json = JSON.stringify(config).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/[<&]/g, '')}</title>
<style nonce="${nonce}">html,body{margin:0;height:100%;background:#181B1A}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script nonce="${nonce}">window.__REVIEW__=${json}</script><script nonce="${nonce}">${script}</script></body></html>`;
}

export const pageHeaders = (nonce: string) => ({
  'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'x-frame-options': 'DENY',
});

/** Handles a request that has passed the door. */
export type Route = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void> | void;

export interface Front {
  port: number;
  /** True when the port asked for was taken and another was used. */
  moved: boolean;
  /** Lets pages be reached under another address too: the name they are published under. */
  allowHost(host: string): void;
  close(): Promise<void>;
}

function listenOn(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = (err: Error) => reject(err);
    server.once('error', failed);
    server.listen(port, host, () => {
      server.off('error', failed);
      resolve();
    });
  });
}

/**
 * Opens the door on a port of this machine. With `orAny`, a port that is taken is not a failure:
 * any free one is used instead, and `moved` says so.
 */
export async function openFront(options: { host: string; port: number; orAny?: boolean }, route: Route): Promise<Front> {
  const hosts = new Set<string>();
  const server = createServer(async (req, res) => {
    try {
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
      await route(req, res, url);
    } catch (err) {
      if (res.headersSent) return;
      send(res, err instanceof HttpError ? err.status : 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
  let moved = false;
  try {
    await listenOn(server, options.port, options.host);
  } catch (err) {
    if (!options.orAny || (err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
    moved = true;
    await listenOn(server, 0, options.host);
  }
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;
  for (const name of [options.host, '127.0.0.1', 'localhost', '[::1]']) hosts.add(`${name}:${port}`.toLowerCase());
  return {
    port,
    moved,
    allowHost: (host) => void hosts.add(host.toLowerCase()),
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      // A browser keeps its connection open for more; there will be none.
      server.closeAllConnections();
      await closed;
    },
  };
}
