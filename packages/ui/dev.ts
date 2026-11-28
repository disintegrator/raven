// The review app on a Vite dev server, so that a change to a part shows as soon as it is saved, with
// no build. It runs against a review that raven is serving: start one (`bun run raven serve` in a
// checkout, or `raven review`), and give its link.
//
//   bun run dev <link> [--port 5173]
//
// The page is the one `raven serve` gives (dev/index.html mounts cli/src/web/main.ts), with
// what the server would have put in it (the review's key, its folder, its path) read from the link's
// own page. The page's calls go to the dev server, which passes them on to raven's with raven's own
// address as their origin: raven answers only calls from its own pages. Open the address this
// prints: it is the link's, on the dev server.
//
// RAVEN_RUNTIME=react runs it on React itself, rather than on Redact.
import { parseArgs } from 'node:util';
import { createServer, type Plugin } from 'vite';
import { appPlugins, type Runtime } from './build.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '5173' } } });
if (!positionals[0]) {
  console.error('Usage: bun run dev <link of a review raven is serving> [--port 5173]');
  process.exit(2);
}
const link = new URL(positionals[0]);

/** What raven's page holds for the app (PageConfig in cli/src/web/main.ts), as the page's own text. */
async function pageConfig(): Promise<string> {
  const res = await fetch(link).catch((error: unknown) => {
    throw new Error(`raven is not serving ${link.origin}: ${String(error)}`);
  });
  const page = await res.text();
  const found = /window\.__REVIEW__=(.*?)<\/script>/.exec(page);
  if (!res.ok || !found) throw new Error(`${link.origin}${link.pathname} is not a review's page (${res.status}): is the key in the link?`);
  return found[1]!;
}

const fromRaven: Plugin = {
  name: 'raven-page-config',
  // Read again for each page: a review served again under the same link has the same key.
  async transformIndexHtml() {
    return [{ tag: 'script', children: `window.__REVIEW__=${await pageConfig()}`, injectTo: 'head-prepend' }];
  },
};

const runtime: Runtime = process.env.RAVEN_RUNTIME === 'react' ? 'react' : 'redact';
await pageConfig();
const server = await createServer({
  root: new URL('./dev/', import.meta.url).pathname,
  configFile: false,
  mode: 'development',
  plugins: [...appPlugins(runtime, { dev: true, minify: false }), fromRaven],
  server: {
    port: Number(values.port),
    strictPort: true,
    proxy: {
      // A review's calls: /api/… when it is the only one, /r/<id>/api/… among several.
      '^(/r/[^/]+)?/api/': { target: link.origin, changeOrigin: true, headers: { origin: link.origin } },
    },
  },
});
await server.listen();
const address = `http://localhost:${values.port}${link.pathname}${link.search}`;
console.log(`The review of ${link.origin}, from source on ${runtime === 'react' ? 'React' : 'Redact'}: ${address}`);
