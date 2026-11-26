// A standalone host: the review app in a plain browser page, talking to the engine over HTTP.
// It proves the UI and engine need no Paseo, and it is the quickest way to try a review.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { handlers, ReviewEngine, type EngineOptions } from '@paseo-review/core';
import { methods, type MethodName } from '@paseo-review/protocol';

export interface ServeOptions {
  dir: string;
  base?: string;
  head?: string;
  title?: string;
  port: number;
  host: string;
  /** Engine settings: where state and caches live, and the gh runner (tests keep GitHub out). */
  engine?: EngineOptions;
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function send(res: ServerResponse, status: number, value: unknown, type = 'application/json') {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(value) : String(value));
}

export async function serve(opts: ServeOptions): Promise<{ url: string; close(): Promise<void> }> {
  const engine = new ReviewEngine(opts.engine);
  const table = handlers(engine);
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./web/main.ts', import.meta.url))],
    bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, write: false, logLevel: 'silent',
  });
  const js = bundle.outputFiles[0]!.text.replace(/<\/script/gi, '<\\/script');
  const config = JSON.stringify({ dir: opts.dir }).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Review</title>
<style>html,body{margin:0;height:100%;background:#181B1A}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script>window.__REVIEW__=${config}</script><script>${js}</script></body></html>`;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/') return send(res, 200, html, 'text/html');
      if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
      const input = (await body(req)) as Record<string, unknown>;
      if (url.pathname === '/api/open') {
        const head = opts.head ?? (input.scope === 'committed' ? 'HEAD' : 'WORKTREE');
        const summary = await engine.open({ dir: opts.dir, ...(opts.base ? { base: opts.base, baseReason: 'the base given with --base' } : {}), head });
        return send(res, 200, { ...summary, title: opts.title ?? `${summary.worktree ? 'Working tree' : summary.head} against ${summary.baseRef}` });
      }
      const name = url.pathname.replace(/^\/api\/rpc\//, '') as MethodName;
      if (!(name in methods)) return send(res, 404, { error: `Unknown method ${name}` });
      const parsed = methods[name].input.safeParse(input);
      if (!parsed.success) return send(res, 400, { error: parsed.error.message });
      const call = table[name] as (i: unknown) => Promise<unknown>;
      return send(res, 200, await call(parsed.data));
    } catch (err) {
      return send(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
  await new Promise<void>((resolve) => server.listen(opts.port, opts.host, resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;
  return {
    url: `http://${opts.host}:${port}/`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await engine.dispose();
    },
  };
}
