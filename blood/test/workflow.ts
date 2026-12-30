// One review, through the independent doors of the release binary. Every call starts a new process:
// nobody can rely on a previous process, a shared object, or the same in-memory host being there.
import { test, expect } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const raven = process.env.RAVEN_BIN ?? join(import.meta.dir, '../out/raven');
type ObjectOnWire = Record<string, unknown>;

test('Pi inquiries, a private draft, a follow-up, an offline copy and a changed approval share one record', () => {
  const home = mkdtempSync(join(tmpdir(), 'raven-workflow-'));
  const repo = join(home, 'example');
  const env = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', HOME: home,
    XDG_STATE_HOME: join(home, 'state'), XDG_CONFIG_HOME: join(home, 'config'), RAVEN_LSP: 'off', BROWSER: 'none',
  };
  const run = (cmd: string, args: string[], input = '') => execFileSync(cmd, args, {
    cwd: home, env, input, timeout: 15_000, encoding: 'utf8', maxBuffer: 16 << 20,
  });
  const flags = ['--repo', repo, '--base', 'main'];
  const lines = (requests: ObjectOnWire[], agent = false) => run(raven,
    ['host', ...flags, ...(agent ? ['--agent'] : [])], requests.map(r => JSON.stringify(r) + '\n').join(''),
  ).trim().split('\n').map(line => JSON.parse(line));
  const plugin = (method: string, input: ObjectOnWire) => {
    const [v, r] = lines([{ id: 1, method: 'hello', input: {} }, { id: 2, method, input }]);
    expect(v.result.version).toBe(1);
    if (r.error) throw new Error(`${method}: ${r.error}`);
    return r.result;
  };
  const direct = (agent: boolean, ...commands: ObjectOnWire[]) => {
    const replies = lines([{ type: 'open' }, ...commands].map((command, i) => ({ id: i + 1, command })), agent);
    return Array.from({ length: commands.length + 1 }, (_, i) => {
      const reply = replies.find(r => r.id === i + 1);
      if (!reply?.answer) throw new Error(`Request ${i + 1}: ${JSON.stringify(reply)}`);
      return reply.answer;
    }).at(-1);
  };
  const reviewer = (...commands: ObjectOnWire[]) => direct(false, ...commands);
  const agent = (...commands: ObjectOnWire[]) => direct(true, ...commands);
  try {
    run('git', ['init', '-q', '-b', 'main', repo]);
    const git = (...args: string[]) => run('git', ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args]);
    const path = 'read.ts';
    const code = join(repo, path);
    const policy = 'A missing entry is not an empty value.';
    writeFileSync(join(repo, 'policy.txt'), policy + '\n');
    writeFileSync(code, 'export function read(value: string) { return value }\n');
    git('add', '.');
    git('commit', '-qm', 'original');
    git('switch', '-qc', 'work');
    const updated = '  return value ?? "missing"';
    const text = `export function read(value?: string) {\n${updated}\n}\n`;
    writeFileSync(code, text);
    const index = readFileSync(join(repo, '.git/index'));
    plugin('inquiry', {
      title: 'How is absence handled?', summary: 'An empty value **survives**.', numbered: true,
      stops: [{ path: 'policy.txt', line: 1, body: 'The existing rule.' }, { path, line: 2, body: 'Only nullish values fall back.' }],
    });
    const { change, review } = reviewer();
    const snapshot_id = change.snapshot_id;
    const [inquiry] = review.inquiries;
    expect(inquiry.stops[0].quote).toContain(policy);
    const unit = change.files[0].units.find((u: { name: string }) => u.name === 'read');
    const anchor = { path, unit: unit.key, lines: { start: 2, end: 2 }, quote: updated, side: 'head' };
    const body = 'DRAFT: should this string be localized?';
    const on = { type: 'note', on: { inquiry: inquiry.id, note: inquiry.stops[1].id } };
    const question = 'Does this also preserve spaces?';
    const saved = reviewer(
      { type: 'set_viewed', snapshot_id, unit: unit.key, fingerprint: unit.fingerprint, viewed: true },
      { type: 'save_comment', snapshot_id, body, anchor }, { type: 'ask', snapshot_id, on, body: question },
    ).review;
    const [comment] = saved.comments;
    expect(saved.questions[0].sent).toBe(false);
    for (const result of [plugin('describe', {}), agent()]) {
      expect(JSON.stringify(result)).not.toContain(body);
      expect(JSON.stringify(result)).not.toContain(question);
    }
    const { ticket, text: prepared } = reviewer({ type: 'prepare', snapshot_id, decision: 'ask' });
    expect(prepared).toContain(question);
    expect(prepared).not.toContain(body);
    expect(agent({ type: 'take' }).answer ?? null).toBeNull();
    reviewer({ type: 'send', ticket });
    const { answer } = agent({ type: 'take' });
    expect(answer.ticket).toBe(ticket);
    expect(answer.questions[0].body).toBe(question);
    expect(answer.comments).toEqual([]);
    agent({ type: 'took', ticket });
    const reply = 'Yes, `??` preserves spaces.';
    plugin('reply', { replies: [{ id: answer.questions[0].id, body: reply }] });
    expect(reviewer().review.questions[0].reply.body).toBe(reply);
    expect(agent().review.comments).toEqual([]);
    const out = join(home, 'copy.html');
    run(raven, ['share', ...flags, '--out', out]);
    const payload = /<script type="application\/json" id="raven-data">([^<]+)<\/script>/.exec(readFileSync(out, 'utf8'))![1]!;
    const copy = JSON.parse(payload);
    expect(copy.review.questions[0].reply.body).toBe(reply);
    expect(copy.excerpts[0].lines).toContain(policy);
    expect(copy.review.outgoing).toEqual([]);
    expect(payload).not.toContain(repo);
    expect(payload).not.toContain(ticket);
    const approval = reviewer({ type: 'delete', id: comment.id, revision: comment.revision }, { type: 'prepare', snapshot_id, decision: 'approve' });
    reviewer({ type: 'send', ticket: approval.ticket });
    writeFileSync(code, text.replace('??', '||'));
    expect(agent({ type: 'take' }).answer ?? null).toBeNull();
    const fresh = reviewer();
    expect(fresh.change.review_id).toBe(change.review_id);
    expect(fresh.change.snapshot_id).not.toBe(snapshot_id);
    expect(fresh.review.marks[0].state).toBe('changed');
    expect(fresh.review.outgoing[0].stale).toBe(true);
    expect(reviewer({ type: 'since_viewed', snapshot_id: fresh.change.snapshot_id, unit: unit.key }).hunks.length).toBeGreaterThan(0);
    expect(readFileSync(join(repo, '.git/index'))).toEqual(index);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}, 60_000);
