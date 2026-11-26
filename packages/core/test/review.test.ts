import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ReviewEngine } from '../src/index.ts';
import { fixture } from './fixture.ts';

const stateRoot = mkdtempSync(join(tmpdir(), 'paseo-review-state-'));
const engines: ReviewEngine[] = [];
const engine = () => {
  const e = new ReviewEngine({ stateRoot });
  engines.push(e);
  return e;
};
after(() => Promise.all(engines.map((e) => e.dispose())));

const GO = (body: string) => `package app\n\nfunc A() {\n\t${body}\n}\n\nfunc B() {}\n`;

function repoWithChange() {
  const repo = fixture();
  repo.commit('base', { 'app.go': 'package app\n', '.gitattributes': 'gen/** linguist-generated\n' });
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('change', { 'app.go': GO('return'), 'gen/types.go': 'package gen\n' });
  return repo;
}

test('viewed marks survive a restart and come back when the agent changes the code', async () => {
  const repo = repoWithChange();
  const first = engine();
  const s1 = await first.open({ dir: repo.dir, base: 'main', head: 'feature' });
  await first.mark(s1.id, ['app.go#A', 'app.go#B'], true);

  repo.commit('agent edits A', { 'app.go': GO('println("x")') });
  const second = engine();
  const s2 = await second.open({ dir: repo.dir, base: 'main', head: 'feature' });
  const state = await second.reviewState(s2.id);
  assert.deepEqual(state.viewed, { 'app.go#A': 'changed', 'app.go#B': 'viewed' });
  repo.cleanup();
});

test('comments quote their code, render for an agent, and are sent once', async () => {
  const repo = repoWithChange();
  const e = engine();
  const s = await e.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'comments' });
  const c = await e.upsertComment(s.id, { anchor: { path: 'app.go', side: 'new', line: 4 }, body: 'Return an error here.' });
  assert.deepEqual([c.quote, c.anchor.key, c.sent], ['\treturn', 'app.go#A', false]);
  const { markdown, comments } = await e.feedback(s.id);
  assert.equal(comments.length, 1);
  assert.match(markdown, /## app\.go/);
  assert.match(markdown, /line 4, in A:/);
  assert.match(markdown, /Return an error here\./);
  await e.markSent(s.id, [c.id], 'test');
  assert.equal((await e.feedback(s.id)).comments.length, 0);
  repo.cleanup();
});

test('"show once" applies to this review only and persists with it', async () => {
  const repo = repoWithChange();
  const e = engine();
  const s = await e.open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'once' });
  assert.equal(s.files.find((f) => f.path === 'gen/types.go')!.disposition, 'skipped');
  const shown = await e.override(s.id, 'gen/types.go', 'show');
  assert.deepEqual(shown.files.find((f) => f.path === 'gen/types.go')!.decidedBy, { kind: 'override', value: 'show' });
  const other = await engine().open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'another' });
  assert.equal(other.files.find((f) => f.path === 'gen/types.go')!.disposition, 'skipped');
  const reloaded = await engine().open({ dir: repo.dir, base: 'main', head: 'feature', reviewId: 'once' });
  assert.equal(reloaded.files.find((f) => f.path === 'gen/types.go')!.disposition, 'shown');
  repo.cleanup();
});
