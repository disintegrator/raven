// The built program, run as people and agents run it: what it prints, what it serves and to whom, and what
// it leaves behind. Everything is in folders of its own, and `gh` and `tailscale` are stand-ins.
//   bun blood/cli/build.ts && bun test ./blood/cli/e2e.ts
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { alive, commandLine, Page, sleep, until, type World, world } from './world.ts';

setDefaultTimeout(60_000);
const worlds: World[] = [];
const fresh = (settings?: string) => { const w = world(settings); worlds.push(w); return w; };
afterEach(async () => { for (const w of worlds.splice(0)) await w.done(); });

test('it says which it is, and what it doesn’t know', async () => {
  const w = fresh();
  expect((await w.run('--version')).out).toMatch(/^raven \S+\n$/);
  expect((await w.run('--help')).out).toContain('review [DIRECTORY]');
  expect(await w.run('nonsense')).toMatchObject({ code: 2, out: '' });
  expect(await w.run('review', '--nonsense')).toMatchObject({ code: 2, out: '' });
  for (const args of [['--open', '--no-open'], ['--wait', 'x'], ['--wait', '0'], ['--no-wait', '--wait', '1'], ['--port', '5'], [w.repo, '--repo', w.repo], [join(w.dir, 'nowhere')], [w.dir], ['--base', 'nowhere']]) {
    const r = await w.run('review', ...args);
    expect({ args, code: r.code, out: r.out }).toEqual({ args, code: 1, out: '' });
    expect(r.err).toStartWith('raven: ');
  }
  expect(await w.status()).toEqual({ running: false });
});

test('comments go to the command that waits, and count as sent once it has them', async () => {
  const w = fresh();
  const c = w.start(['review', '--title', 'Add <widgets>']);
  const page = await Page.open(await c.link());
  await c.waiting();
  expect(c.err).toContain('review of "Add <widgets>" (1 file, +1 -1 against ');
  await until(() => page.events.some((e) => e.type === 'agent_waits' && e.waits), 'the page hears that a command waits');
  await page.comment('Why not `newer`?');
  await page.answer('comment');
  const r = await c.ended();
  expect(r.code).toBe(0);
  expect(r.out).toContain('Why not `newer`?');
  expect(r.out).toContain('a.go');
  await until(() => page.review.comments[0]?.sent && page.review.outgoing.length === 0, 'the page hears that it was taken');
  // The page stays, and the next command comes back to it.
  const again = w.start(['review', '--json', '--wait', '0.01']);
  const none = await again.ended();
  expect(none.code).toBe(3);
  expect(none.err).toContain('open already');
  expect(await again.link()).toBe(await c.link());
  expect(JSON.parse(none.out)).toMatchObject({ decision: 'none', comments: [], review: { files: 1, additions: 1, deletions: 1, url: await c.link() } });
});

test('an answer given with nobody waiting is kept, may be taken back, and outlasts the background process', async () => {
  const w = fresh();
  const r = await w.run('review', '--no-wait');
  expect(r.code).toBe(0);
  const page = await Page.open(r.out.trim());
  await page.comment('Kept');
  await page.ok({ type: 'withdraw', ticket: await page.answer('comment') });
  expect((await w.run('review', '--wait', '0.02')).code).toBe(3);
  await page.answer('comment');
  expect((await w.run('background', 'stop')).out).toContain('has ended');
  await until(() => page.closed, 'the page is told');
  expect(page.closed).toMatchObject({ code: 1001 });
  const next = await w.run('review', '--json');
  expect(next.code).toBe(0);
  expect(JSON.parse(next.out)).toMatchObject({ decision: 'commented', comments: [{ path: 'a.go', line: 4, side: 'head', body: 'Kept', quote: '\treturn "new"' }] });
  expect((await w.run('review', '--wait', '0.02')).code).toBe(3);
});

test('an approval of what is no longer there is not handed over', async () => {
  const w = fresh();
  const page = await Page.open((await w.run('review', '--no-wait')).out.trim());
  await page.answer('approve');
  w.put('repo/b.txt', 'two\n');
  expect((await w.run('review', '--wait', '0.03')).code).toBe(3);
  await until(() => page.review.outgoing[0]?.stale, 'the page hears that its approval is stale');
  await page.read();
  await page.answer('approve');
  const r = await w.run('review', '--json');
  expect(JSON.parse(r.out)).toMatchObject({ decision: 'approved', comments: [], review: { files: 2 } });
});

test('a question reaches the command, and its reply reaches the page', async () => {
  const w = fresh();
  const c = w.start(['review', '--json']);
  const page = await Page.open(await c.link());
  await page.ok({ type: 'ask', snapshot_id: page.change.snapshot_id, on: { type: 'code', anchor: { unit: 'a.go#A', path: 'a.go', side: 'head', lines: { start: 3, end: 4 }, quote: '' } }, body: 'Who calls this?' });
  await page.answer('ask');
  const { decision, questions } = JSON.parse((await c.ended()).out);
  expect(decision).toBe('asked');
  expect(await w.run('reply', 'q999', 'No')).toMatchObject({ code: 1, out: '' });
  expect((await w.run('reply', questions[0].id, 'Only `main`.')).code).toBe(0);
  await until(() => page.review.questions[0]?.reply?.body === 'Only `main`.', 'the reply is on the page');
});

test('a command that is stopped says there is no answer, and one that is killed is let go', async () => {
  const w = fresh();
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    const c = w.start(['review']);
    await c.waiting();
    c.child.kill(signal);
    const r = await c.ended(5000);
    expect({ signal, code: r.code }).toEqual({ signal, code: 3 });
    expect(r.out).toContain('stopped waiting');
  }
  const c = w.start(['review']);
  await c.waiting();
  expect((await w.running()).reviews[0].waiting).toBe(1);
  c.child.kill('SIGKILL');
  await until(async () => (await w.running()).reviews[0].waiting === 0, 'nobody waits');
});

test('two commands at once start one background process, and get one page', async () => {
  const w = fresh();
  const all = await Promise.all(Array.from({ length: 5 }, () => w.run('review', '--no-wait')));
  for (const r of all) expect(r).toMatchObject({ code: 0, out: all[0]!.out });
  expect((await w.running()).reviews.length).toBe(1);
  // Another base is another page of the same review.
  expect((await w.run('review', '--no-wait', '--base', 'HEAD')).out).not.toBe(all[0]!.out);
});

test('a page belongs to who has its link, asks from it and names this machine', async () => {
  const w = fresh();
  const link = (await w.run('review', '--no-wait')).out.trim();
  const url = new URL(link);
  const get = (path: string, headers: Record<string, string> = {}, method = 'GET') => fetch(`${url.origin}${path}`, { headers, method });
  const outer = await get(url.pathname);
  expect(outer.status).toBe(200);
  const policy = outer.headers.get('content-security-policy')!;
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(outer.headers.get('referrer-policy')).toBe('no-referrer');
  expect(outer.headers.get('cache-control')).toBe('no-store');
  expect(await outer.text()).not.toContain('allow-same-origin');
  const inner = await get(`${url.pathname}page`);
  const rules = inner.headers.get('content-security-policy')!;
  expect(rules).toStartWith('sandbox allow-scripts allow-downloads allow-modals;');
  expect(rules).not.toContain('connect-src');
  expect(rules).toContain(`frame-ancestors ${url.origin};`);
  const nonce = /script-src 'nonce-([^']+)'/.exec(rules)![1]!;
  const html = await inner.text();
  expect(html).toContain(`<script nonce="${nonce}">`);
  expect((await get(`${url.pathname}page`)).headers.get('content-security-policy')).not.toContain(nonce);

  const key = url.pathname.split('/')[2]!;
  const wrong = `${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`;
  const refused: [string, Record<string, string>, string, number][] = [
    ['/', {}, 'GET', 404], ['/r/', {}, 'GET', 404], [`/r/${wrong}/`, {}, 'GET', 404], [`/r/${key}`, {}, 'GET', 404], [`/r/${key}/x`, {}, 'GET', 404], [`/r/${key}/page/..`, {}, 'GET', 200],
    [url.pathname, { host: 'evil.example' }, 'GET', 403], [url.pathname, { host: `evil.example:${url.port}` }, 'GET', 403], [url.pathname, { origin: 'https://evil.example' }, 'GET', 403],
    [url.pathname, { origin: 'null' }, 'GET', 403], [url.pathname, {}, 'POST', 405], [url.pathname, {}, 'OPTIONS', 405],
  ];
  for (const [path, headers, method, status] of refused) expect({ path, headers, method, status: (await get(path, headers, method)).status }).toEqual({ path, headers, method, status });

  const upgrade = { upgrade: 'websocket', connection: 'Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' };
  for (const [origin, status] of [[undefined, 403], ['null', 403], ['https://evil.example', 403], [`https://${url.host}`, 403], [`http://127.0.0.1:1`, 403]] as const) {
    expect({ origin, line: (await raw(url, `GET ${url.pathname}ws HTTP/1.1\r\nHost: ${url.host}\r\n${Object.entries({ ...upgrade, ...(origin ? { origin } : {}) }).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`)).split('\r\n')[0] }).toEqual({ origin, line: `HTTP/1.1 ${status} Forbidden` });
  }
  expect((await get(`${url.pathname}ws`, { origin: url.origin })).status).toBe(400);
});

/** Sends bytes, and gives back what came until the other side ended it. */
function raw(url: URL, text: string | Buffer, ms = 5000): Promise<string> {
  return new Promise((done, no) => {
    let got = '';
    const s = connect(Number(url.port), url.hostname, () => s.write(text));
    s.setTimeout(ms, () => { s.destroy(); no(new Error(`it was left open: ${got}`)); });
    s.on('data', (d) => (got += d.toString('latin1')));
    s.on('close', () => done(got));
    s.on('error', () => done(got));
  });
}

test('what is no request, or too much, ends the connection and nothing else', async () => {
  const w = fresh();
  const link = (await w.run('review', '--no-wait')).out.trim();
  const url = new URL(link);
  expect(await raw(url, 'nonsense\r\n\r\n')).toStartWith('HTTP/1.1 400');
  expect(await raw(url, `GET ${url.pathname} HTTP/1.1\r\nHost: ${url.host}\r\nHost: ${url.host}\r\n\r\n`)).toStartWith('HTTP/1.1 400');
  expect(await raw(url, `POST ${url.pathname} HTTP/1.1\r\nHost: ${url.host}\r\nContent-Length: 10\r\n\r\n0123456789`)).toStartWith('HTTP/1.1 413');
  expect(await raw(url, `GET / HTTP/1.1\r\nX: ${'x'.repeat(20_000)}`)).toStartWith('HTTP/1.1 431');

  const page = await Page.open(link);
  page.send('not json');
  page.send('!page');
  page.send('{"id":7,"command":{"type":"nonsense"}}\n{"id":8}');
  expect((await page.ask({ type: 'nonsense' })).code).toBe('bad_request');
  // What is an agent's is not a page's, whoever writes to its socket.
  for (const command of [{ type: 'take' }, { type: 'took', ticket: 't' }, { type: 'reply', replies: [{ question: 'q1', body: 'x' }] }, { type: 'show_as', view: 'file' }]) {
    expect({ type: command.type, answer: (await page.ask(command)).type }).toEqual({ type: command.type, answer: 'failed' });
  }
  page.send('x'.repeat(1_100_000));
  await until(() => page.closed, 'it is closed');
  expect(page.closed!.code).toBe(1009);
  const next = await Page.open(link);
  // Text only.
  next.send(new Uint8Array([0xff, 0xfe]));
  await until(() => next.closed, 'it is closed');
  expect(next.closed!.code).toBe(1002);
  expect((await Page.open(link)).change.files.length).toBe(1);
});

test('the newest page has the review, and nothing meant for the last one', async () => {
  const w = fresh();
  const link = (await w.run('review', '--no-wait')).out.trim();
  const first = await Page.open(link);
  // Asked for as it is replaced: the answers would have the second page's numbers.
  for (let i = 0; i < 20; i++) void first.ask({ type: 'open' }).catch(() => {});
  const second = await Page.open(link);
  await until(() => first.closed, 'the first is closed');
  expect(first.closed).toMatchObject({ code: 4000 });
  await second.comment('From the second');
  expect(second.review.comments.length).toBe(1);
  expect((await second.ok({ type: 'read_file', snapshot_id: second.change.snapshot_id, path: 'a.go' })).type).toBe('file');
});

test('a review whose process dies is started again with its page', async () => {
  const w = fresh();
  const link = (await w.run('review', '--no-wait')).out.trim();
  const page = await Page.open(link);
  await page.comment('Before');
  const { pid } = await w.running();
  const review = w.processes().find((p) => p !== pid && commandLine(p).endsWith(' background review'))!;
  // Nothing about the review is on its command line, which everybody can read.
  expect(commandLine(review).split(' ').slice(1)).toEqual(['background', 'review']);
  process.kill(review, 'SIGKILL');
  await until(() => page.closed, 'the page is told');
  expect(page.closed).toMatchObject({ code: 4001 });
  expect((await until(() => Page.open(link).catch(() => undefined), 'it comes back')).review.comments[0].body).toBe('Before');
});

test('nothing is left when it ends, however it ends', async () => {
  const w = fresh();
  const link = (await w.run('review', '--no-wait')).out.trim();
  const page = await Page.open(link);
  const { pid } = await w.running();
  expect(w.processes().length).toBe(2);
  process.kill(pid, 'SIGTERM');
  await until(() => w.processes().length === 0, 'both are gone');
  await until(() => page.closed, 'the page is told');
  expect(existsSync(join(w.dir, 'run/raven-blood/background.sock'))).toBe(false);
  // Killed outright, it leaves its socket: its review ends by itself, and the next takes the place.
  const again = await Page.open((await w.run('review', '--no-wait')).out.trim());
  process.kill((await w.running()).pid, 'SIGKILL');
  await until(() => w.processes().length === 0, 'the review ends with it');
  await until(() => again.closed, 'the page is told');
  expect((await w.run('review', '--no-wait')).code).toBe(0);
});

test('with nobody at it, it ends by itself; a page or a command that waits keeps it', async () => {
  const w = fresh('[web]\nport = 0\nidle = "1s"\n');
  const link = (await w.run('review', '--no-wait')).out.trim();
  const page = await Page.open(link);
  await sleep(2500);
  expect((await w.status()).running).toBe(true);
  await page.leave();
  await until(() => w.processes().length === 0, 'it ends');
  const c = w.start(['review']);
  await c.waiting();
  await sleep(2500);
  expect(c.child.exitCode).toBe(null);
  c.child.kill('SIGINT');
  expect((await c.ended()).code).toBe(3);
  await until(() => w.processes().length === 0, 'it ends');
});

test('without a background process the page ends with the command', async () => {
  const w = fresh();
  const c = w.start(['review', '--no-background', '--json']);
  const page = await Page.open(await c.link());
  await page.comment('Alone');
  await page.answer('comment');
  expect(JSON.parse((await c.ended()).out).decision).toBe('commented');
  await until(() => w.processes().length === 0, 'nothing is left');
  expect(await w.status()).toEqual({ running: false });
  // Also when the command can't tidy up.
  const s = w.start(['serve']);
  await s.link();
  s.child.kill('SIGKILL');
  await until(() => w.processes().length === 0, 'nothing is left');
  const t = w.start(['serve', w.repo, '--base', 'HEAD']);
  await t.link();
  t.child.kill('SIGINT');
  const r = await t.ended();
  expect(r.code).toBe(0);
  expect(r.out.trim()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/r\/[0-9a-f]{48}\/$/);
  expect(readdirSync(join(w.dir, 'run/raven-blood')).filter((f) => f.startsWith('own-'))).toEqual([]);
});

test('a port that is taken is said, and another used only where the address may change', async () => {
  const w = fresh();
  using taken = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
  expect(await w.run('serve', '--port', String(taken.port))).toMatchObject({ code: 1, out: '' });
  w.put('config/raven/config.toml', `[web]\nport = ${taken.port}\n`);
  const r = await w.run('review', '--no-wait');
  expect(r.code).toBe(0);
  expect(r.err).toContain('usual port is taken');
});

test('its folder has to be the person’s own', async () => {
  const w = fresh();
  const dir = join(w.dir, 'run/raven-blood');
  mkdirSync(dir, { mode: 0o755 });
  chmodSync(dir, 0o755);
  expect(await w.run('review', '--no-wait')).toMatchObject({ code: 1, out: '' });
  chmodSync(dir, 0o700);
  expect((await w.run('review', '--no-wait')).code).toBe(0);
  expect(statSync(join(dir, 'background.sock')).mode & 0o777).toBe(0o600);
  const v = fresh();
  mkdirSync(join(v.dir, 'elsewhere'), { mode: 0o700 });
  symlinkSync(join(v.dir, 'elsewhere'), join(v.dir, 'run/raven-blood'));
  expect((await v.run('review', '--no-wait')).code).toBe(1);
});

test('a browser is opened once, with the link and no shell', async () => {
  const w = fresh();
  w.program('browser', `printf '%s\\n' "$@" >> "${w.dir}/opened"`);
  const opened = () => (existsSync(join(w.dir, 'opened')) ? readFileSync(join(w.dir, 'opened'), 'utf8').trim().split('\n') : []);
  const env = { BROWSER: 'browser --new;touch /tmp/no' };
  const c = w.start(['review'], env);
  const link = await c.link();
  await c.waiting();
  expect(c.err).toContain('which is opening');
  await until(() => opened().length >= 3, 'it is opened');
  expect(opened()).toEqual(['--new;touch', '/tmp/no', link]);
  // The page is open already: the reviewer is there.
  expect((await w.start(['review', '--no-wait'], env).ended()).code).toBe(0);
  await sleep(300);
  expect(opened().length).toBe(3);
});

test('the tailnet: published once, reached under that name only, and taken down', async () => {
  const w = fresh();
  const fake = `echo "$@" >> "${w.dir}/calls"
case $1 in
  status) echo '{"BackendState":"Running","Self":{"DNSName":"Box.example.ts.net."}}' ;;
  serve) echo "See https://login.tailscale.com/f/serve"; sleep 0.3; echo "Available within your tailnet:"; echo "https://box.example.ts.net:\${2#--https=}/"
    trap 'echo ended >> "${w.dir}/calls"; exit 0' INT TERM; while :; do sleep 0.1; done ;;
esac`;
  w.program('tailscale', fake);
  const calls = () => readFileSync(join(w.dir, 'calls'), 'utf8').trim().split('\n');
  const r = await w.run('review', '--no-wait', '--tailscale');
  expect(r.code).toBe(0);
  const { port } = await w.running();
  const tailnet = new URL(r.out.trim());
  expect(tailnet.origin).toBe(`https://box.example.ts.net:${port}`);
  expect((await w.run('review', '--no-wait', '--tailscale')).out).toBe(r.out);
  expect(calls().filter((c) => c.startsWith('serve'))).toEqual([`serve --https=${port} http://127.0.0.1:${port}`]);
  const at = (headers: Record<string, string>, path = tailnet.pathname) => fetch(`http://127.0.0.1:${port}${path}`, { headers });
  const page = await at({ host: tailnet.host });
  expect(page.status).toBe(200);
  expect(page.headers.get('content-security-policy')).toContain(`connect-src wss://${tailnet.host}`);
  expect((await at({ host: `other.example.ts.net:${port}` })).status).toBe(403);
  expect((await at({ host: tailnet.host, origin: `http://127.0.0.1:${port}` })).status).toBe(403);
  await w.run('background', 'stop');
  await until(() => calls().includes('ended'), 'it is taken down');
});

test('a tailnet that isn’t there is said, and the page is on this machine', async () => {
  const w = fresh('[web]\nport = 0\ntailscale = true\n');
  const say = async () => { const r = await w.run('review', '--no-wait'); expect(r.code).toBe(0); expect(r.out).toStartWith('http://127.0.0.1:'); return r.err; };
  expect(await say()).toContain('not on your tailnet');
  w.program('tailscale', `case $1 in status) echo '{"BackendState":"Stopped","Self":{"DNSName":"box.example.ts.net."}}' ;; esac`);
  expect(await say()).toContain('not connected');
  w.program('tailscale', `case $1 in status) echo '{"BackendState":"Running","Self":{"DNSName":"box.example.ts.net."}}' ;; serve) echo "Serve is not enabled on your tailnet."; echo "To enable, visit https://login.tailscale.com/f/serve"; exit 1 ;; esac`);
  expect(await say()).toContain('To enable, visit https://login.tailscale.com/f/serve');
  expect((await w.run('review', '--no-wait', '--no-tailscale')).err).not.toContain('tailnet');
});

test('an answer that nobody reads is kept', async () => {
  const w = fresh();
  const page = await Page.open((await w.run('review', '--no-wait')).out.trim());
  await page.comment('Still here');
  await page.answer('comment');
  // Its standard output is closed before it writes.
  const child = Bun.spawn(['sh', '-c', `"$0" review 2>/dev/null | true; exec "$0" review`, w.raven], { cwd: w.repo, env: w.env, stdout: 'pipe', stderr: 'ignore' });
  const out = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  expect(out).toContain('Still here');
});

test('the pull request gives the base and the title, unless they are named or it is not asked', async () => {
  const w = fresh();
  w.git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  w.git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  w.git('switch', '-qc', 'widgets');
  w.put('repo/c.txt', 'more\n');
  w.git('add', '.');
  w.git('commit', '-qm', 'more');
  w.program('gh', `echo asked >> "${w.dir}/asked"; echo '[{"number":12,"title":"Add widgets","body":"","url":"https://github.com/o/r/pull/12","author":{"login":"a"},"state":"OPEN","baseRefName":"dev"}]'`);
  const asked = () => existsSync(join(w.dir, 'asked'));
  expect((await w.run('review', '--no-wait', '--no-pr')).err).not.toContain('widgets');
  expect(asked()).toBe(false);
  await w.run('background', 'stop');
  const c = w.start(['review']);
  const page = await Page.open(await c.link());
  expect(c.err).toContain('review of "Add widgets (#12)" (2 files, ');
  expect(page.change).toMatchObject({ base: { rev: 'origin/dev' }, base_why: 'the base of pull request #12' });
  const named = await w.run('review', '--no-wait', '--base', 'HEAD', '--title', 'Mine');
  expect(named.err).toContain('review of "Mine" (');
  expect(named.err).toContain('against HEAD)');
  // The reviewer looks at it against another base, and the command that waits has the answer all the same.
  await page.ok({ type: 'set_base', base: 'HEAD' });
  await page.read();
  await page.answer('approve');
  expect((await c.ended()).code).toBe(0);
});

test('summary and rules say what is reviewed, and what is left out', async () => {
  const w = fresh();
  w.put('repo/gen/a.txt', 'generated\n');
  expect((await w.run('summary')).out).toContain('gen/a.txt');
  expect((await w.run('rules', 'add', 'gen/**', 'maybe')).code).toBe(1);
  expect((await w.run('rules', 'add', 'gen/**', 'skip')).code).toBe(0);
  const left = (await w.run('summary')).out;
  expect(left.slice(left.indexOf('Left out'))).toContain('gen/a.txt');
  const line = /:(\d+) {2}gen\/\*\*/.exec((await w.run('rules')).out)![1]!;
  expect((await w.run('rules', 'remove', '999')).code).toBe(1);
  expect((await w.run('rules', 'remove', line)).code).toBe(0);
  expect((await w.run('summary')).out).not.toContain('Left out');
  // Nothing of it is in the checkout.
  expect(w.git('status', '--short', '.gitattributes')).toBe('');
});

test('a background process of another build makes way, but not under somebody’s page', async () => {
  const w = fresh();
  const mine = join(w.dir, 'raven');
  const run = () => { const r = Bun.spawnSync([mine, 'review', '--no-wait'], { cwd: w.repo, env: w.env }); const err = r.stderr.toString(); if (r.exitCode !== 0) throw new Error(`raven review left with ${r.exitCode}: ${err}`); return { link: r.stdout.toString().trim(), err }; };
  copyFileSync(w.raven, mine);
  run();
  const first = (await w.running()).pid;
  run();
  expect((await w.running()).pid).toBe(first);
  rmSync(mine);
  copyFileSync(w.raven, mine);
  const { link } = run();
  const second = (await w.running()).pid;
  expect(second).not.toBe(first);
  const page = await Page.open(link);
  // The file is another by now, and the process still starts reviews with its own.
  rmSync(mine);
  copyFileSync(w.raven, mine);
  expect(run().err).toContain('another version');
  expect((await w.running()).pid).toBe(second);
  await page.comment('Still served');
  await page.leave();
  await until(async () => !(await w.running()).reviews.some((r: { watched: boolean }) => r.watched), 'the page is gone');
  run();
  expect((await w.running()).pid).not.toBe(second);
});

/** A stand-in that serves until it is ended. It notes its own number, and that of a program it started. */
const serving = (w: World, onEnd: string) => {
  w.program('tailscale', `case $1 in
  status) echo '{"BackendState":"Running","Self":{"DNSName":"box.example.ts.net."}}' ;;
  serve) ${onEnd}
    sleep 300 & echo "$$ $!" > "${w.dir}/serving"
    echo "Available within your tailnet:"; echo "https://box.example.ts.net:\${2#--https=}/"
    while :; do sleep 0.1; done ;;
esac`);
  return () => readFileSync(join(w.dir, 'serving'), 'utf8').trim().split(' ').map(Number);
};
const published = async (w: World) => {
  expect((await w.run('review', '--no-wait', '--tailscale')).out).toStartWith('https://box.example.ts.net:');
  return (await w.running()) as { pid: number; port: number };
};
const keeper = (w: World) => w.processes().find((p) => commandLine(p).includes(' background tailnet '))!;

test('the tailnet is let go of when the background process is killed outright', async () => {
  const w = fresh();
  const asked = serving(w, `trap 'kill $!; echo asked > "${w.dir}/asked"; exit 0' INT`);
  const { pid } = await published(w);
  const all = asked();
  expect(all.every(alive)).toBe(true);
  process.kill(pid, 'SIGKILL');
  await until(() => !all.some(alive), 'tailscale serve ends', 3000);
  expect(existsSync(join(w.dir, 'asked'))).toBe(true);
  await until(() => w.processes().length === 0, 'nothing is left', 3000);
});

test('a tailscale that won’t end is made to, with all it started', async () => {
  for (const how of ['SIGKILL', 'SIGTERM', 'stop'] as const) {
    const w = fresh();
    const stubborn = serving(w, "trap '' INT TERM HUP");
    const { pid } = await published(w);
    const all = stubborn();
    if (how === 'stop') await w.run('background', 'stop');
    else process.kill(pid, how);
    await until(() => !all.some(alive), `${how}: tailscale serve ends`, 6000);
    await until(() => w.processes().length === 0, `${how}: nothing is left`, 3000);
  }
});

test('when what watches over the tailnet is killed, the tailnet is let go of, and the next command has it back', async () => {
  const w = fresh();
  const serve = serving(w, '');
  const { pid } = await published(w);
  const [first] = serve();
  process.kill(keeper(w), 'SIGKILL');
  await until(() => !alive(first!), 'tailscale serve ends', 3000);
  const { status } = await w.status();
  expect(status).toMatchObject({ pid, publishing: false, unpublished: expect.stringContaining('not on your tailnet') });
  expect(status.published ?? null).toBe(null);
  await published(w);
  expect(alive(serve()[0]!)).toBe(true);
  // Told to end, it ends what it watches over first.
  const [second] = serve();
  process.kill(keeper(w), 'SIGTERM');
  await until(() => !alive(second!), 'tailscale serve ends', 3000);
});

test('a tailscale that isn’t installed is said', async () => {
  const w = fresh();
  serving(w, '');
  // It answers once, and is gone when it is to serve.
  w.program('tailscale', `rm "$0"; echo '{"BackendState":"Running","Self":{"DNSName":"box.example.ts.net."}}'`);
  const only = join(w.dir, 'only');
  mkdirSync(only);
  for (const name of ['git', 'rm']) symlinkSync(Bun.which(name)!, join(only, name));
  const r = await w.start(['review', '--no-wait', '--tailscale'], { PATH: `${join(w.dir, 'bin')}:${only}` }).ended();
  expect(r).toMatchObject({ code: 0, out: expect.stringMatching(/^http:\/\/127/) });
  expect(r.err).toContain('tailscale could not be started: No such file');
});

test('one that is still ending is waited for, and not taken for one that runs', async () => {
  const w = fresh();
  // Its tailscale has to be killed, so it has no socket any more for a second before it is gone.
  const slow = serving(w, "trap '' INT TERM HUP");
  const first = await published(w);
  expect((await w.run('background', 'stop')).out).toContain('has ended');
  // Said once it is so: whoever takes the port next is on no tailnet.
  expect(slow().some(alive)).toBe(false);
  // It lets go of its lock as the very last thing.
  await until(() => !alive(first.pid), 'it is gone', 500);

  const second = await published(w);
  process.kill(second.pid, 'SIGTERM');
  await until(() => !existsSync(join(w.dir, 'run/raven-blood/background.sock')), 'it has no socket');
  expect(alive(second.pid)).toBe(true);
  // Several at once: one of them starts the next, and the others find it.
  const all = await Promise.all(Array.from({ length: 4 }, () => w.run('review', '--no-wait')));
  for (const r of all) expect(r).toMatchObject({ code: 0, out: all[0]!.out });
  expect(alive(second.pid)).toBe(false);
  const third = (await w.running()).pid;
  expect(third).not.toBe(second.pid);
  await until(() => w.processes().filter((p) => commandLine(p).includes('background run')).length === 1, 'the others have left', 3000);
});

test('a review that hangs holds up the next background process, and doesn’t keep it from starting', async () => {
  const w = fresh();
  const hang = async () => {
    const page = await Page.open((await w.run('review', '--no-wait')).out.trim());
    await page.comment('Kept');
    await page.leave();
    const { pid } = await w.running();
    const review = w.processes().find((p) => commandLine(p).endsWith(' background review'))!;
    process.kill(review, 'SIGSTOP');
    return { pid, review };
  };
  // Started while the last one ends, by itself or because it was told to.
  const first = await hang();
  process.kill(first.pid, 'SIGTERM');
  await until(() => !existsSync(join(w.dir, 'run/raven-blood/background.sock')), 'it has no socket');
  expect((await w.run('review', '--no-wait')).code).toBe(0);
  expect([first.pid, first.review].some(alive)).toBe(false);
  const second = await hang();
  expect((await w.run('background', 'stop')).code).toBe(0);
  expect(alive(second.review)).toBe(false);
  const page = await Page.open((await w.run('review', '--no-wait')).out.trim());
  expect(page.review.comments.length).toBe(2);
});

test('told to stop while others start the next, it is stopped for the one and started for the others', async () => {
  const w = fresh();
  serving(w, "trap '' INT TERM HUP");
  for (let i = 0; i < 5; i++) {
    const { pid } = await published(w);
    const stop = w.start(['background', 'stop']);
    await until(() => !existsSync(join(w.dir, 'run/raven-blood/background.sock')), 'it has no socket');
    const [stopped, ...rest] = await Promise.all([stop.ended(6000), ...Array.from({ length: 3 }, () => w.run('review', '--no-wait'))]);
    expect(stopped).toMatchObject({ code: 0, out: expect.stringContaining('has ended') });
    for (const r of rest) expect(r).toMatchObject({ code: 0, out: rest[0]!.out });
    expect((await w.running()).pid).not.toBe(pid);
    expect(alive(pid)).toBe(false);
  }
});

test('a review holds nothing of its background process’s, and leaves with it also when it hangs', async () => {
  const w = fresh();
  const page = await Page.open((await w.run('review', '--no-wait')).out.trim());
  const { pid } = await w.running();
  const review = w.processes().find((p) => commandLine(p).endsWith(' background review'))!;
  if (process.platform === 'linux') {
    const holds = (p: number) => readdirSync(`/proc/${p}/fd`).map((fd) => { try { return readlinkSync(`/proc/${p}/fd/${fd}`); } catch { return ''; } });
    expect(holds(pid).some((x) => x.endsWith('.background.lock'))).toBe(true);
    const own = new Set(holds(pid).filter((x) => x.startsWith('socket:') || x.endsWith('.lock')));
    expect(holds(review).filter((x) => own.has(x))).toEqual([]);
  }
  process.kill(review, 'SIGSTOP');
  process.kill(pid, 'SIGKILL');
  await until(() => page.closed, 'the page is told');
  const from = Date.now();
  expect((await w.run('review', '--no-wait')).code).toBe(0);
  expect(Date.now() - from).toBeLessThan(5000);
  // Where the system hasn't let it go on already, now that nobody is there to do so.
  try { process.kill(review, 'SIGCONT'); } catch { /* it is gone */ }
  await until(() => !alive(review), 'it is gone');
});
