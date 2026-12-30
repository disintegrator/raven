// The review page of a checkout, on this machine only, for as long as this runs. For development and
// for trying it: a program that hosts reviews does what this does itself (README.md, "The frame").
//   bun blood/web/serve.ts [--repo DIR] [--base REV] [--head REV] [--state DIR] [--port N]
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ServerWebSocket } from 'bun';

const { values: args } = parseArgs({
  options: { repo: { type: 'string', default: '.' }, base: { type: 'string' }, head: { type: 'string' }, state: { type: 'string' }, port: { type: 'string', default: '0' } },
});
// Fixed when this starts. Nothing a page says is a path to run, or to read a checkout from.
const raven = process.env.RAVEN_BIN ?? join(import.meta.dir, '../out/raven');
const page = process.env.RAVEN_PAGE ?? join(import.meta.dir, 'dist/page.html');
for (const [file, make] of [[raven, 'blood/check.sh'], [page, 'bun blood/web/build.ts']] as const) {
  if (!existsSync(file)) { console.error(`${file} isn't built: ${make}`); process.exit(1); }
}
const repo = realpathSync(args.repo);
const token = randomBytes(24).toString('hex');
const LIMIT = 1 << 20; // a request, by the host's own rule
/** What only an agent may say. The host refuses it from here too. */
const AGENTS = new Set(['take', 'took', 'reply', 'put_inquiry', 'fold', 'show_as']);

const nonce = () => randomBytes(16).toString('base64');
const common = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
const SANDBOX = 'allow-scripts allow-downloads allow-modals';

function outer(): Response {
  const n = nonce();
  const body = `<!doctype html><meta charset="utf-8"><title>Raven</title>
<style nonce="${n}">html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden;background:#181b1a}</style>
<iframe title="Raven" sandbox="${SANDBOX}" src="page"></iframe>
<script nonce="${n}">
const frame = document.querySelector('iframe'), settings = ${JSON.stringify({ base: args.base, head: args.head }).replace(/</g, '\\u003c')}
let started = false
addEventListener('message', e => {
  if (started || e.source !== frame.contentWindow || !e.data?.ready) return
  started = true
  const { port1, port2 } = new MessageChannel(), socket = new WebSocket('ws://' + location.host + location.pathname + 'ws')
  const waiting = []
  port1.onmessage = ({ data }) => {
    if (typeof data !== 'string') return
    if (socket.readyState === 0) waiting.push(data); else if (socket.readyState === 1) socket.send(data)
  }
  socket.onopen = () => { for (const line of waiting) socket.send(line) }
  socket.onmessage = ({ data }) => port1.postMessage(data)
  socket.onclose = ({ reason }) => port1.postMessage({ closed: reason || 'Raven stopped. Start it again and reload; copy what you were writing first.' })
  frame.contentWindow.postMessage({ raven: 1, settings }, '*', [port2])
  frame.focus()
})
</script>`;
  return new Response(body, { headers: { ...common, 'content-security-policy': `default-src 'none'; script-src 'nonce-${n}'; style-src 'nonce-${n}'; frame-src 'self'; connect-src ws://${host()}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` } });
}

/** The page has no origin and can reach nothing: only the port it is given. */
function inner(): Response {
  const n = nonce();
  const html = readFileSync(page, 'utf8')
    .replace('<!--raven:data-->', () => '<script type="application/json" id="raven-data">{"dev":true}</script>')
    .replace('<script>', () => `<script nonce="${n}">`);
  return new Response(html, { headers: { ...common, 'content-security-policy': `sandbox ${SANDBOX}; default-src 'none'; script-src 'nonce-${n}' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; frame-ancestors http://${host()}; base-uri 'none'; form-action 'none'` } });
}

/** `early` is what the page asked before its host was there, and `waiting` how many bytes that is: at most `LIMIT`. */
type Data = { child?: ChildProcess; early: string[]; waiting: number };
let current: ServerWebSocket<Data> | undefined;
/** The host started last, also once its page is gone. */
let last: ChildProcess | undefined;

const ending = new WeakMap<ChildProcess, Promise<void>>();
/** Its input ends first: the host then carries out what it was asked, and leaves on its own. Once for each. */
function end(child: ChildProcess): Promise<void> {
  // One that never started has nothing to end, and says no more.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode) return Promise.resolve();
  let ended = ending.get(child);
  if (!ended) {
    ended = new Promise<void>((done) => {
      const term = setTimeout(() => child.kill('SIGTERM'), 1500);
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      child.once('exit', () => { clearTimeout(term); clearTimeout(kill); done(); });
      child.stdin?.end();
    });
    ending.set(child, ended);
  }
  return ended;
}

const server = Bun.serve<Data>({
  hostname: '127.0.0.1',
  port: Number(args.port),
  fetch(req, server): Response | undefined {
    const url = new URL(req.url);
    // Another site's name can be made to lead here; its page would still say that name.
    if (req.headers.get('host') !== host()) return new Response('Not here', { status: 403 });
    if (req.method !== 'GET') return new Response('Not here', { status: 405 });
    if (url.pathname === `/${token}/`) return outer();
    if (url.pathname === `/${token}/page`) return inner();
    if (url.pathname === `/${token}/ws`) {
      if (req.headers.get('origin') !== `http://${host()}`) return new Response('Not here', { status: 403 });
      return server.upgrade(req, { data: { early: [], waiting: 0 } }) ? undefined : new Response('Not here', { status: 400 });
    }
    return new Response('Not here', { status: 404 });
  },
  websocket: {
    maxPayloadLength: LIMIT,
    backpressureLimit: 256 << 20,
    idleTimeout: 0,
    async open(ws) {
      // One page at a time, so that a reload doesn't leave the last one's host behind. That one finishes
      // first: it may still be keeping what this page is about to ask for.
      const before = current;
      current = ws;
      before?.close(4000, 'This review was opened in another tab.');
      if (last) await end(last);
      if (current !== ws) return;
      const child = spawn(raven, ['host', '--repo', repo, ...(['base', 'head', 'state'] as const).flatMap((k) => (args[k] ? [`--${k}`, args[k]] : []))], { stdio: ['pipe', 'pipe', 'inherit'] });
      ws.data.child = last = child;
      for (const line of ws.data.early.splice(0)) child.stdin!.write(line);
      let parts: Buffer[] = [];
      child.stdout!.on('data', (chunk: Buffer) => {
        for (let at; (at = chunk.indexOf(10)) >= 0; chunk = chunk.subarray(at + 1)) {
          parts.push(chunk.subarray(0, at));
          ws.send(Buffer.concat(parts).toString('utf8'));
          parts = [];
        }
        parts.push(chunk);
      });
      child.stdin!.on('error', () => {}); // it left; `exit` says so
      child.on('error', (e) => ws.close(4001, e.message.slice(0, 100)));
      child.on('exit', () => ws.close(4001));
    },
    message(ws, data) {
      try {
        const { id, command } = JSON.parse(String(data));
        if (!Number.isSafeInteger(id) || typeof command?.type !== 'string' || AGENTS.has(command.type)) throw new Error('not a request of the page');
        // What is compared was settled when this started.
        if (command.type === 'open') Object.assign(command, { base: args.base ?? null, head: args.head ?? null });
        const line = `${JSON.stringify({ id, command })}\n`;
        const { child } = ws.data;
        if (child) {
          if (child.stdin?.writable) child.stdin.write(line);
          return;
        }
        ws.data.waiting += Buffer.byteLength(line);
        if (ws.data.waiting > LIMIT) {
          ws.data.early.length = 0;
          ws.close(1009, 'Too much was asked before the review could be opened. Reload the page.');
        } else ws.data.early.push(line);
      } catch (e) {
        console.error(`raven web: passed over a message: ${(e as Error).message}`);
      }
    },
    close(ws) {
      if (current === ws) current = undefined;
      if (ws.data.child) void end(ws.data.child);
    },
  },
});
function host(): string { return `127.0.0.1:${server.port}`; }

async function leave() {
  current?.close(1001);
  if (last) await end(last);
  void server.stop(true);
  process.exit(0);
}
process.on('SIGINT', leave);
process.on('SIGTERM', leave);
console.log(`http://${host()}/${token}/`);
