// The standalone server's door: who may open the page and call it, and how a waited-for review is
// answered. Plain HTTP, no browser, so each request says exactly what a browser or an attacker would.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { defaultSettings } from '@raven/core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served, type ServeOptions } from '../src/serve.ts';

const scratch = mkdtempSync(join(tmpdir(), 'raven-host-'));
process.env.XDG_STATE_HOME = join(scratch, 'state');

const servers: Served[] = [];
after(async () => {
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
});

function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', { 'a.txt': 'one\n' });
  repo.git('branch', 'base');
  repo.commit('second', { 'a.txt': 'one\ntwo\n', 'b.txt': 'new\n' });
  return repo;
}
async function start(repo: Fixture, more: Partial<ServeOptions> = {}): Promise<Served> {
  const settings = defaultSettings(join(scratch, 'config.toml'));
  settings.lsp.enabled = false;
  const served = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', port: 0, host: '127.0.0.1', engine: { settings, gh: async () => { throw new Error('offline'); } }, ...more });
  servers.push(served);
  return served;
}

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; text: string; json: Record<string, unknown> }
/** One request, with every header as given: a Host or Origin a browser would not let a page choose. */
function ask(served: Served, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: served.port, path, method: init.method ?? 'GET', headers: init.headers ?? {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: Record<string, unknown> = {};
        try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(init.body);
  });
}
const token = (served: Served) => served.key.slice(3);
/** A call as the page makes it. */
const call = (served: Served, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  ask(served, path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-raven-token': token(served), ...headers }, body: JSON.stringify(body) });

test('the page opens only from the link that carries its key', async () => {
  const served = await start(repository());
  assert.match(served.url, /^http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]{32}$/);
  const bare = await ask(served, '/');
  assert.equal(bare.status, 403);
  assert.match(bare.text, /opens from the link that the raven command printed/);
  assert.ok(!bare.text.includes(token(served)));
  assert.equal((await ask(served, '/?t=not-the-key')).status, 403);

  const page = await ask(served, `/${served.key}`);
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-type']), /^text\/html/);
  // Its scripts run only with the nonce this response names; nothing may frame it or follow it out.
  const csp = String(page.headers['content-security-policy']);
  const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
  assert.ok(nonce, csp);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self'/);
  assert.equal(page.text.match(/<script nonce="([^"]+)"/g)?.length, 2);
  assert.ok(page.text.includes(`<script nonce="${nonce}">`));
  assert.equal(page.headers['referrer-policy'], 'no-referrer', 'the key in the link does not travel to sites the review links to');
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['cache-control'], 'no-store');
  // Each response has its own nonce.
  assert.ok(!String((await ask(served, `/${served.key}`)).headers['content-security-policy']).includes(nonce));
});

test('a call needs the key, JSON, and an address the server was given out under', async () => {
  const served = await start(repository());
  const json = { 'content-type': 'application/json' };
  // No key, or the wrong one.
  assert.equal((await ask(served, '/api/open', { method: 'POST', headers: json, body: '{}' })).status, 401);
  assert.equal((await ask(served, '/api/open', { method: 'POST', headers: { ...json, 'x-raven-token': 'x'.repeat(32) }, body: '{}' })).status, 401);
  // The key in the address is not enough for a call: a form on another site could send that.
  assert.equal((await ask(served, `/api/open${served.key}`, { method: 'POST', headers: json, body: '{}' })).status, 401);
  // A "simple" request, the kind another site's page can send without asking first, is not read.
  assert.equal((await call(served, '/api/open', {}, { 'content-type': 'text/plain' })).status, 415);
  // A hostile name pointed at this machine: the request names a host the server was never given out under.
  const rebound = await call(served, '/api/open', {}, { host: `evil.example:${served.port}` });
  assert.equal(rebound.status, 403);
  assert.match(String(rebound.json.error), /not served under that address/);
  assert.equal((await ask(served, `/${served.key}`, { headers: { host: 'evil.example' } })).status, 403);
  // Another site's page, or one with no origin of its own.
  assert.equal((await call(served, '/api/open', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(served, '/api/open', {}, { origin: 'null' })).status, 403);

  // The page itself.
  const opened = await call(served, '/api/open', { scope: 'committed' }, { origin: `http://127.0.0.1:${served.port}` });
  assert.equal(opened.status, 200);
  assert.equal((opened.json.total as { files: number }).files, 2);
  assert.equal((await call(served, '/api/open', {}, { host: `localhost:${served.port}`, origin: `http://localhost:${served.port}` })).status, 200);

  // Published under another name: that name is let in, and no other.
  const tailnet = `box.example.ts.net:${served.port}`;
  assert.equal((await call(served, '/api/open', {}, { host: tailnet, origin: `https://${tailnet}` })).status, 403);
  served.allowHost(tailnet.toUpperCase());
  assert.equal((await call(served, '/api/open', {}, { host: tailnet, origin: `https://${tailnet}` })).status, 200);
  assert.equal((await ask(served, `/${served.key}`, { headers: { host: tailnet } })).status, 200);

  assert.equal((await call(served, '/api/open', { pad: 'x'.repeat(1024 * 1024 + 10) })).status, 413);
  assert.equal((await call(served, '/api/rpc/nothing.here')).status, 404);
  assert.equal((await ask(served, '/api/open', { headers: { 'x-raven-token': token(served) } })).status, 404, 'calls are posted');
  assert.equal((await ask(served, '/favicon.ico')).status, 204);
});

test("a call that names a folder is about this review's repository, whatever it says", async () => {
  const repo = repository();
  const served = await start(repo);
  const rules = await call(served, '/api/rpc/rules.list', { dir: '/somewhere/else/entirely' });
  assert.equal(rules.status, 200, rules.text);
  assert.ok(Array.isArray(rules.json.rules));
});

test('a waited-for review is answered once, with its comments', async () => {
  const served = await start(repository(), { waiting: { who: 'The command that opened this review' } });
  const page = await ask(served, `/${served.key}`);
  assert.ok(page.text.includes('"answers":{"who":"The command that opened this review"}'));
  const opened = await served.opened;
  assert.equal(opened?.total.files, 2, 'the change is read ahead, before the page asks');
  const id = String((await call(served, '/api/open', { scope: 'committed' })).json.id);

  assert.equal((await call(served, '/api/send', { changeSetId: id })).status, 400, 'nothing to send yet');
  const comment = await call(served, '/api/rpc/comment.upsert', { changeSetId: id, anchor: { path: 'a.txt', side: 'new', line: 2 }, body: 'Why two?' });
  assert.equal(comment.status, 200, comment.text);
  const early = await call(served, '/api/approve', { changeSetId: id });
  assert.equal(early.status, 400);
  assert.match(String(early.json.error), /comments that have not been sent/);

  let settled = false;
  void served.answer.then(() => { settled = true; });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(settled, false);
  // Pressed twice at once: one answer. The other is refused while the first is answered (409), or
  // once the review has closed (410), whichever it comes in time for.
  const [first, second] = await Promise.all([call(served, '/api/send', { changeSetId: id }), call(served, '/api/send', { changeSetId: id })]);
  const [won, lost] = [first.status, second.status].sort();
  assert.equal(won, 200);
  assert.ok(lost === 409 || lost === 410, `the second press was answered ${lost}`);
  const answer = await served.answer;
  assert.equal(answer.decision, 'commented');
  assert.ok(answer.decision === 'commented' && answer.comments.length === 1 && answer.markdown.includes('Why two?') && answer.markdown.includes('## a.txt'));
  // The review is closed: the page hears so on anything it asks next.
  const later = await call(served, '/api/rpc/review.get', { changeSetId: id });
  assert.equal(later.status, 410);
  assert.match(String(later.json.error), /answered and is closed/);
});

test('with no comments, the answer is approval; with nobody waiting, there is nobody to answer', async () => {
  const waited = await start(repository(), { waiting: { who: 'The command that opened this review' } });
  const id = String((await call(waited, '/api/open', {})).json.id);
  assert.equal((await call(waited, '/api/approve', { changeSetId: id })).status, 200);
  assert.deepEqual(await waited.answer, { decision: 'approved' });

  const kept = await start(repository());
  const other = String((await call(kept, '/api/open', {})).json.id);
  const nobody = await call(kept, '/api/send', { changeSetId: other });
  assert.equal(nobody.status, 409);
  assert.match(String(nobody.json.error), /Nobody is waiting on this review/);
  assert.equal((await call(kept, '/api/approve', { changeSetId: other })).status, 409);
});
