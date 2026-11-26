// The history of existing code: blame at the merge base, a declaration's history, one commit, and
// pull requests from GitHub through gh (faked here), cached on disk.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ReviewEngine } from '../src/index.ts';
import { parseSubject } from '../src/history/git.ts';
import { githubHomeOf, type GhRun } from '../src/history/github.ts';
import { fixture } from './fixture.ts';

const engines: ReviewEngine[] = [];
after(() => Promise.all(engines.map((e) => e.dispose())));

test('pull request numbers and GitHub homes', () => {
  assert.deepEqual(parseSubject('feat: add x (#12)'), { subject: 'feat: add x', pr: 12 });
  assert.deepEqual(parseSubject('Merge pull request #7 from a/b'), { subject: 'Merge pull request #7 from a/b', pr: 7 });
  assert.deepEqual(parseSubject('fix: plain subject'), { subject: 'fix: plain subject' });
  const home = { host: 'github.com', owner: 'acme', name: 'app' };
  for (const url of ['https://github.com/acme/app.git', 'https://github.com/acme/app', 'git@github.com:acme/app.git', 'ssh://git@github.com/acme/app.git', 'https://x-access-token:t@github.com/acme/app.git']) {
    assert.deepEqual(githubHomeOf(url), home, url);
  }
  assert.equal(githubHomeOf('https://gitlab.com/acme/app.git'), undefined);
  assert.equal(githubHomeOf('/home/me/src/app'), undefined);
});

const PARSE_V1 = ['package app', '', '// Parse reads one record.', 'func Parse(s string) string {', '\tv := trim(s)', '\treturn v', '}', '', 'func trim(s string) string { return s }', ''];
const PARSE_V2 = ['package app', '', '// Parse reads one record.', 'func Parse(s string) string {', '\tif s == "" {', '\t\treturn ""', '\t}', '\tv := trim(s)', '\treturn v', '}', '', 'func trim(s string) string { return s }', ''];

/** main: #10 adds Parse, #11 guards it, #12 renames across five files. feature: rewrites Parse's body. */
function repoWithHistory() {
  const repo = fixture();
  repo.git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  const c10 = repo.commit('feat: add the parser (#10)', { 'app/parse.go': PARSE_V1.join('\n') });
  const c11 = repo.commit('fix: guard empty input (#11)', { 'app/parse.go': PARSE_V2.join('\n') });
  const files: Record<string, string> = { 'app/parse.go': PARSE_V2.join('\n').replace('one record', 'a single record') };
  for (let i = 0; i < 4; i++) files[`docs/${i}.md`] = `renamed ${i}\n`;
  const c12 = repo.commit('chore: rename everything (#12)', files);
  repo.git('checkout', '--quiet', '-b', 'feature');
  const body = [...PARSE_V2.slice(0, 2), '// Parse reads a single record.', 'func Parse(s string) string {', '\treturn strings.TrimSpace(s)', '}', '', ...PARSE_V2.slice(11)];
  repo.commit('feat: simpler parse', { 'app/parse.go': body.join('\n'), 'app/new.go': 'package app\n' });
  return { repo, c10, c11, c12 };
}

function engineWith(gh?: GhRun) {
  const e = new ReviewEngine({
    stateRoot: mkdtempSync(join(tmpdir(), 'paseo-review-state-')),
    cacheRoot: mkdtempSync(join(tmpdir(), 'paseo-review-cache-')),
    sweepingFiles: 5,
    ...(gh ? { gh } : {}),
  });
  engines.push(e);
  return e;
}

test('blame says which commit wrote each existing line, removed lines included', async () => {
  const { repo, c10, c11, c12 } = repoWithHistory();
  const engine = engineWith();
  const s = await engine.open({ dir: repo.dir, base: 'main', head: 'feature' });
  const b = await engine.blame(s.id, 'app/parse.go');
  const at = (n: number) => b.runs.find((r) => n >= r.start && n <= r.end)?.sha;
  assert.equal(b.at, s.mergeBase);
  // Base lines: 3 is the renamed comment (#12), 5-7 the guard (#11), 8-9 the original body (#10).
  assert.deepEqual([at(3), at(5), at(7), at(8), at(9)], [c12, c11, c11, c10, c10]);
  assert.deepEqual(b.commits[c11], { sha: c11, subject: 'fix: guard empty input', pr: 11, time: b.commits[c11]!.time });
  assert.ok(b.runs.every((r, i) => i === 0 || r.start === b.runs[i - 1]!.end + 1), 'runs cover the file in order');
  assert.deepEqual(await engine.blame(s.id, 'app/new.go'), { at: s.mergeBase, runs: [], commits: {} }, 'a new file has no history');
  repo.cleanup();
});

test("a declaration's history lists the changes that shaped it, newest first", async () => {
  const { repo, c10, c11, c12 } = repoWithHistory();
  const engine = engineWith();
  const s = await engine.open({ dir: repo.dir, base: 'main', head: 'feature' });
  const parse = engine.segments(s.id).find((x) => x.name === 'Parse')!;
  const h = await engine.lineHistory(s.id, 'app/parse.go', parse.base![0], parse.base![1]);
  assert.deepEqual(h.entries.map((e) => [e.commit.sha, e.commit.pr, e.sweeping]), [[c12, 12, true], [c11, 11, false], [c10, 10, false]]);
  const created = h.entries.at(-1)!;
  assert.equal(created.deletions, 0, 'the oldest change created the lines');
  assert.ok(created.diff.some((l) => l === '+func Parse(s string) string {'));
  assert.deepEqual([h.entries[1]!.additions, h.entries[1]!.deletions], [3, 0]);
  assert.equal(h.truncated, false);
  const fresh = await engine.lineHistory(s.id, 'app/new.go', 1, 1);
  assert.deepEqual(fresh.entries, []);
  repo.cleanup();
});

test('a commit has its author, files and GitHub links; its pull request comes from gh and is cached', async () => {
  const { repo, c11 } = repoWithHistory();
  const calls: string[][] = [];
  let fail = false;
  const gh: GhRun = async (args) => {
    calls.push(args);
    if (fail) throw new Error('GitHub did not answer within 15 seconds');
    return JSON.stringify({ number: 11, title: 'Guard empty input', body: 'Why: empty lines crashed it.', url: 'https://github.com/acme/app/pull/11', author: { login: 'octo' }, state: 'MERGED', mergedAt: '2026-01-02T00:00:00Z' });
  };
  const engine = engineWith(gh);
  const s = await engine.open({ dir: repo.dir, base: 'main', head: 'feature' });
  const c = await engine.commit(s.id, c11.slice(0, 10));
  assert.equal(c.sha, c11);
  assert.deepEqual(c.author, { name: 'Test', email: 'test@example.com' });
  assert.deepEqual(c.files, [{ path: 'app/parse.go', additions: 3, deletions: 0 }]);
  assert.equal(c.url, `https://github.com/acme/app/commit/${c11}`);
  assert.equal(c.prUrl, 'https://github.com/acme/app/pull/11');

  const first = await engine.pullRequest(s.id, 11);
  assert.deepEqual(first.pr && [first.pr.title, first.pr.author, first.pr.body], ['Guard empty input', 'octo', 'Why: empty lines crashed it.']);
  assert.deepEqual(calls[0], ['pr', 'view', '11', '--repo', 'acme/app', '--json', 'number,title,body,url,author,state,mergedAt']);
  assert.equal((await engine.pullRequest(s.id, 11)).pr?.number, 11);
  assert.equal(calls.length, 1, 'the second read comes from the cache');

  fail = true;
  assert.deepEqual(await engine.pullRequest(s.id, 12), { unavailable: 'GitHub did not answer within 15 seconds' });
  assert.deepEqual(await engine.pullRequest(s.id, 12), { unavailable: 'GitHub did not answer within 15 seconds' });
  assert.equal(calls.length, 2, 'a failure is remembered for a few minutes');
  repo.cleanup();
});

test('a repository without a GitHub origin says so instead of calling gh', async () => {
  const { repo } = repoWithHistory();
  repo.git('remote', 'set-url', 'origin', 'https://gitlab.com/acme/app.git');
  let called = false;
  const engine = engineWith(async () => ((called = true), '{}'));
  const s = await engine.open({ dir: repo.dir, base: 'main', head: 'feature' });
  assert.deepEqual(await engine.pullRequest(s.id, 11), { unavailable: 'this repository has no GitHub remote named origin' });
  assert.equal(called, false);
  assert.equal((await engine.commit(s.id, s.mergeBase)).url, undefined);
  repo.cleanup();
});

test('the pull request cache lives under the cache root, one file per pull request', async () => {
  const { repo } = repoWithHistory();
  const cache = mkdtempSync(join(tmpdir(), 'paseo-review-cache-'));
  const engine = new ReviewEngine({ stateRoot: mkdtempSync(join(tmpdir(), 'paseo-review-state-')), cacheRoot: cache, gh: async () => JSON.stringify({ number: 10, title: 't', body: '', url: 'u', state: 'MERGED' }) });
  engines.push(engine);
  const s = await engine.open({ dir: repo.dir, base: 'main', head: 'feature' });
  await engine.pullRequest(s.id, 10);
  assert.deepEqual(readdirSync(join(cache, 'github', 'github.com', 'acme', 'app')), ['pr-10.json']);
  repo.cleanup();
});
