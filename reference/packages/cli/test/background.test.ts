// The background process, through the command as an agent runs it: started on demand, one page for
// a checkout across commands, an answer that waits for the next command, language servers kept
// between reviews, and an end of its own. Each test has its own folders, so its own process.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { call, comment, raven, repository, review, scratch, stopWorlds, until, world } from './world.ts';

after(stopWorlds);

test('the first command starts the background process, and the page stays after the answer', async () => {
  const w = await world();
  const repo = repository();
  assert.match(raven(w, 'background', 'status').stdout, /The background process is not running\. `raven review` starts it\./);

  const r = review(w, repo, '--json');
  const at = await r.link;
  assert.equal(at.port, w.port, 'the port of the settings: the address is the same from day to day');
  assert.match(r.err(), /raven: review of "feature" \(1 file, \+2 -0 against base\)/);
  assert.match(r.err(), /Waiting for an answer in the browser\. Ctrl\+C stops waiting; the page stays open\./);
  assert.doesNotMatch(r.err(), /open already/);
  // The page knows a command is waiting.
  assert.deepEqual((await call(at, '/api/answers')).json, { waiting: true, who: 'A command' });
  const status = raven(w, 'background', 'status').stdout;
  assert.match(status, /Running since .* serving on port \d+/);
  assert.match(status, /feature .* yes .*\/r\//);

  const id = await comment(at, 'Why twice?');
  assert.deepEqual((await call(at, '/api/send', { changeSetId: id })).json, { sent: 1, delivered: true, closed: false });
  const { code, out } = await r.done;
  assert.equal(code, 0);
  const record = JSON.parse(out) as { decision: string; message: string; comments: unknown[]; review: Record<string, unknown> };
  assert.equal(record.decision, 'commented');
  assert.match(record.message, /## a\.go[\s\S]*Why twice\?/);
  assert.equal(record.review.title, 'feature');
  assert.equal(record.review.url, at.url);

  // The command has gone; the page has not. Nobody waits now, and the comment counts as sent.
  assert.ok(await until(async () => (await call(at, '/api/answers')).json.waiting === false));
  const state = (await call(at, '/api/rpc/review.get', { changeSetId: id })).json as { comments: Array<{ sent: boolean }> };
  assert.deepEqual(state.comments.map((c) => c.sent), [true]);
  // Other pages of the same process are not opened by this page's key.
  assert.equal((await call({ ...at, base: '/r/another-review' }, '/api/open')).status, 404);
  assert.equal((await call({ ...at, token: 'x'.repeat(32) }, '/api/open')).status, 401);
});

test('a command that is ended comes back to the same page, and to an answer given meanwhile', async () => {
  const w = await world();
  const repo = repository();
  const first = review(w, repo);
  const at = await first.link;
  // The command is ended outright, as an agent's tool call that ran out of time is.
  first.child.kill('SIGKILL');
  await first.done;
  assert.ok(await until(async () => (await call(at, '/api/answers')).json.waiting === false), 'the page sees that nobody waits');

  // The reviewer answers anyway. Nobody has it yet, so the comment is not marked as sent.
  const id = await comment(at, 'Name this better.');
  assert.deepEqual((await call(at, '/api/send', { changeSetId: id })).json, { sent: 1, delivered: false, closed: false });
  assert.deepEqual((await call(at, '/api/answers')).json, { waiting: false, who: 'A command', ready: 'comments' });
  const kept = (await call(at, '/api/rpc/review.get', { changeSetId: id })).json as { comments: Array<{ sent: boolean }> };
  assert.deepEqual(kept.comments.map((c) => c.sent), [false]);
  // Taken back, and given again with one more comment: the answer is what stands when it is fetched.
  await call(at, '/api/take-back');
  assert.equal((await call(at, '/api/answers')).json.ready, undefined);
  await call(at, '/api/rpc/comment.upsert', { changeSetId: id, anchor: { path: 'a.go', side: 'new', line: 3 }, body: 'And this one.' });
  await call(at, '/api/send', { changeSetId: id });

  const second = review(w, repo);
  const { code, out, err } = await second.done;
  assert.equal(code, 0);
  assert.match(err, /This review was open already: the same page as before\./);
  assert.ok(err.includes(at.url), 'the same link');
  assert.match(out, /2 comments in 1 file[\s\S]*And this one\.[\s\S]*Name this better\./);
  const sent = (await call(at, '/api/rpc/review.get', { changeSetId: id })).json as { comments: Array<{ sent: boolean }> };
  assert.deepEqual(sent.comments.map((c) => c.sent), [true, true]);
  assert.equal((await call(at, '/api/answers')).json.ready, undefined);
});

test('stopping the command stops the waiting, not the review; approval reaches every command that waits', async () => {
  const w = await world();
  const repo = repository();
  const stopped = review(w, repo);
  const at = await stopped.link;
  stopped.child.kill('SIGINT');
  const s = await stopped.done;
  assert.equal(s.code, 3);
  assert.equal(s.out, `The command stopped waiting before the review was answered. The page stays open at ${at.url}: run the command again to wait for its answer.\n`);

  const late = review(w, repo, '--wait', '0.01', '--json');
  const l = await late.done;
  assert.equal(l.code, 3);
  assert.match(l.out, /"decision": "none"[\s\S]*Nobody answered the review within 0\.01 minutes\. The page stays open at/);

  // Two commands wait on the one page; the answer is for both.
  const [a, b] = [review(w, repo), review(w, repo)];
  assert.deepEqual([(await a.link).url, (await b.link).url], [at.url, at.url]);
  const id = String((await call(at, '/api/open')).json.id);
  assert.deepEqual((await call(at, '/api/approve', { changeSetId: id })).json, { delivered: true, closed: false });
  for (const r of [a, b]) assert.deepEqual(await r.done.then(({ code, out }) => [code, out]), [0, 'The reviewer approved this change with no comments.\n']);
});

test('language servers are kept from one review to the next, and from one checkout to another they are separate', async () => {
  const w = await world();
  const repo = repository();
  const starts = () => (existsSync(w.lspLog) ? readFileSync(w.lspLog, 'utf8').split('\n').filter((l) => l.includes('"method":"initialize"')).length : 0);
  for (let round = 1; round <= 2; round++) {
    const r = review(w, repo);
    const at = await r.link;
    assert.ok(await until(() => starts() >= 1), 'the server for the change is started ahead of the first lookup');
    const id = String((await call(at, '/api/open')).json.id);
    // A lookup through the server, as a click on a name makes.
    const found = await call(at, '/api/rpc/nav.precise', { changeSetId: id, name: 'One', from: { path: 'a.go', line: 5, col: 24 }, wait: 10_000 });
    assert.equal(found.json.status, 'ready', JSON.stringify(found.json));
    await call(at, '/api/approve', { changeSetId: id });
    assert.equal((await r.done).code, 0);
    assert.equal(starts(), 1, `after review ${round}, the server has been started once`);
  }
  const other = repository();
  const r = review(w, other);
  await r.link;
  assert.ok(await until(() => starts() === 2), 'another checkout has a server of its own');
  r.child.kill('SIGINT');
  await r.done;
});

test('it ends on its own when nothing needs it, and a socket left behind does not stop the next one', async () => {
  const w = await world('idle = "1s"', false);
  const repo = repository();
  const r = review(w, repo);
  const at = await r.link;
  const pid = Number(/pid (\d+)/.exec(raven(w, 'background', 'status').stdout)?.[1]);
  assert.ok(pid > 0);
  // While a command waits it stays, however long the settings say.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.match(raven(w, 'background', 'status').stdout, /Running since/);
  const id = String((await call(at, '/api/open')).json.id);
  await call(at, '/api/approve', { changeSetId: id });
  await r.done;
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.ok(await until(() => !alive(), 10_000), 'it ended by itself');
  assert.ok(!existsSync(join(w.home, 'run', 'raven', 'background.sock')), 'and tidied up');
  assert.match(raven(w, 'background', 'status').stdout, /not running/);

  // Killed outright, it leaves its socket behind; the next command starts a new one all the same.
  const again = review(w, repo);
  await again.link;
  const second = Number(/pid (\d+)/.exec(raven(w, 'background', 'status').stdout)?.[1]);
  process.kill(second, 'SIGKILL');
  const ended = await again.done;
  assert.equal(ended.code, 3);
  assert.match(ended.out, /The background process ended before the review was answered/);
  assert.ok(existsSync(join(w.home, 'run', 'raven', 'background.sock')), 'the socket of the killed process is still there');
  const third = review(w, repo);
  await third.link;
  assert.match(raven(w, 'background', 'stop').stdout, /is stopping, and its language servers with it/);
  await third.done;
  assert.ok(await until(() => /not running/.test(raven(w, 'background', 'status').stdout)));
  assert.match(raven(w, 'background', 'stop').stdout, /is not running/);
});

test('it publishes once over the tailnet, for all its reviews, until it ends', async () => {
  const tsDir = mkdtempSync(join(scratch, 'ts-'));
  const tsLog = join(tsDir, 'log');
  writeFileSync(join(tsDir, 'tailscale'), `#!/bin/sh
echo "$@" >> "${tsLog}"
if [ "$1" = status ]; then printf '{"BackendState":"Running","Self":{"DNSName":"box.example.ts.net."}}'; exit 0; fi
if [ "$1" = serve ]; then printf 'Available within your tailnet:\\n\\nhttps://box.example.ts.net:%s/\\n' "\${2#--https=}"; trap 'echo stopped >> "${tsLog}"; exit 0' INT TERM; while :; do sleep 0.05; done; fi
exit 2
`);
  chmodSync(join(tsDir, 'tailscale'), 0o755);
  const w = await world('tailscale = true', false);
  w.env.PATH = `${tsDir}:${process.env.PATH}`;
  const [one, two] = [review(w, repository()), review(w, repository())];
  const [a, b] = [await one.link, await two.link];
  assert.notEqual(a.base, b.base, 'two checkouts, two pages, each with its own key');
  assert.notEqual(a.token, b.token);
  for (const [r, at] of [[one, a], [two, b]] as const) assert.ok(r.err().includes(`https://box.example.ts.net:${w.port}${at.base}/?t=${at.token}\n    on your tailnet`), r.err());
  assert.equal(readFileSync(tsLog, 'utf8').split('\n').filter((l) => l.startsWith('serve ')).length, 1, 'published once');
  // A request that came over the tailnet names the server by its tailnet address.
  assert.equal((await call(a, '/api/open', {}, `box.example.ts.net:${w.port}`)).status, 200);
  assert.match(raven(w, 'background', 'status').stdout, /published at https:\/\/box\.example\.ts\.net:\d+/);
  raven(w, 'background', 'stop');
  await Promise.all([one.done, two.done]);
  assert.ok(await until(() => readFileSync(tsLog, 'utf8').endsWith('stopped\n')), 'taken off the tailnet when it ends');
});
