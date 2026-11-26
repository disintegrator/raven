// Bases a change can be reviewed against: a branch built on unmerged work, a pull request into another
// branch, a base that is not fetched, and the reviewer's choice between them.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ChangeSetSummary } from '@paseo-review/protocol';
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

const options = (s: ChangeSetSummary) => s.baseOptions.map((o) => `${o.current ? '*' : ''}${o.ref} ${o.kind} ${o.total.files}`);

/**
 * main ── c1 ── c2                       origin/main = c2 (origin/HEAD)
 *          └── a1 ── a2                  feature-a, origin/feature-a = a2
 *                     └── b1 ── b2       feature-b (checked out), origin/feature-b = b1
 */
function stacked() {
  const repo = fixture();
  repo.git('remote', 'add', 'origin', 'https://example.invalid/repo.git');
  repo.commit('c0', { 'README.md': 'hello\n' });
  const c1 = repo.commit('c1', { 'main.txt': '1\n' });
  repo.git('checkout', '--quiet', '-b', 'feature-a');
  repo.commit('a1', { 'a1.txt': 'a1\n' });
  repo.commit('a2', { 'a2.txt': 'a2\n' });
  repo.git('checkout', '--quiet', '-b', 'feature-b');
  const b1 = repo.commit('b1', { 'b1.txt': 'b1\n' });
  repo.commit('b2', { 'b2.txt': 'b2\n' });
  repo.git('checkout', '--quiet', 'main');
  const c2 = repo.commit('c2', { 'main.txt': '2\n' });
  repo.git('checkout', '--quiet', 'feature-b');
  repo.git('update-ref', 'refs/remotes/origin/main', c2);
  repo.git('update-ref', 'refs/remotes/origin/feature-a', 'feature-a');
  repo.git('update-ref', 'refs/remotes/origin/feature-b', b1);
  repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  repo.git('branch', '--quiet', '--set-upstream-to=origin/feature-b', 'feature-b');
  return { repo, c1 };
}

test('a branch built on unmerged work is offered its parent branch, and the default stays the base', async () => {
  const { repo } = stacked();
  const s = await engine().open({ dir: repo.dir });
  assert.equal(s.baseRef, 'origin/main');
  assert.equal(s.total.files, 4);
  // The remote-tracking parent wins over the local branch at the same commit; origin/feature-b is this
  // branch's own older push and is not offered.
  assert.deepEqual(options(s), ['origin/feature-a parent 2', '*origin/main default 4']);
  const parent = s.baseOptions.find((o) => o.kind === 'parent')!;
  assert.equal(parent.onDefault, false);
  assert.equal(parent.why, 'the branch this one builds on');
  assert.equal(parent.total.additions, 2);
  assert.equal(s.baseNote, undefined);
  repo.cleanup();
});

test('choosing another base reopens the review against it and is remembered for the review', async () => {
  const { repo } = stacked();
  const first = engine();
  const s1 = await first.open({ dir: repo.dir });
  const s2 = await first.setBase(s1.id, 'origin/feature-a');
  assert.equal(s2.baseRef, 'origin/feature-a');
  assert.deepEqual(s2.files.map((f) => f.path).sort(), ['b1.txt', 'b2.txt']);
  assert.deepEqual(options(s2), ['*origin/feature-a parent 2', 'origin/main default 4']);

  const again = await engine().open({ dir: repo.dir });
  assert.equal(again.baseRef, 'origin/feature-a', 'a new engine reads the choice back');

  // Choosing the host's base again clears the choice.
  const back = await first.setBase(s2.id, 'origin/main');
  assert.equal(back.baseRef, 'origin/main');
  assert.equal((await engine().open({ dir: repo.dir })).baseRef, 'origin/main');
  await assert.rejects(first.setBase(back.id, 'no-such-branch'), /not a commit/);
  repo.cleanup();
});

test('a pull request into another branch is reviewed against its base, with the default branch offered', async () => {
  const { repo } = stacked();
  const s = await engine().open({ dir: repo.dir, head: 'feature-b', base: 'origin/feature-a', baseReason: "the pull request's base", reviewId: 'pr-2' });
  assert.equal(s.baseRef, 'origin/feature-a');
  assert.deepEqual(options(s), ['*origin/feature-a requested 2', 'origin/main default 4']);
  const current = s.baseOptions.find((o) => o.current)!;
  assert.equal(current.why, "the pull request's base");
  assert.equal(current.onDefault, false);
  repo.cleanup();
});

test('a choice holds only while the host suggests the base it was chosen over', async () => {
  const { repo, c1 } = stacked();
  const e = engine();
  const s = await e.open({ dir: repo.dir, reviewId: 'pr-3' });
  await e.setBase(s.id, 'origin/feature-a');
  assert.equal((await e.open({ dir: repo.dir, reviewId: 'pr-3' })).baseRef, 'origin/feature-a');
  // The host now asks for another base (a retargeted pull request, a --base): that base wins.
  const moved = await e.open({ dir: repo.dir, reviewId: 'pr-3', base: c1 });
  assert.equal(moved.baseRef, c1);
  assert.equal(moved.baseOptions.find((o) => o.current)?.kind, 'requested');
  repo.cleanup();
});

test('a base that is not fetched falls back to the default branch with a note', async () => {
  const { repo } = stacked();
  const s = await engine().open({ dir: repo.dir, base: 'origin/release-9', reviewId: 'pr-4' });
  assert.equal(s.baseRef, 'origin/main');
  assert.match(s.baseNote ?? '', /Could not use origin\/release-9 as the base, so this review is against origin\/main/);
  repo.cleanup();
});

test('two names for the same starting point are one option', async () => {
  const { repo } = stacked();
  repo.git('checkout', '--quiet', '-b', 'solo', 'main');
  repo.commit('s1', { 'solo.txt': 'solo\n' });
  const s = await engine().open({ dir: repo.dir, base: 'main' });
  assert.deepEqual(options(s), ['*main requested 1'], 'main and origin/main start at the same commit');
  repo.cleanup();
});

test('uncommitted work on a fresh branch builds on the branch it was made from', async () => {
  const { repo } = stacked();
  repo.git('checkout', '--quiet', '-b', 'feature-c', 'feature-a');
  repo.write({ 'c.txt': 'uncommitted\n' });
  const s = await engine().open({ dir: repo.dir, head: 'WORKTREE' });
  assert.deepEqual(options(s), ['origin/feature-a parent 1', '*origin/main default 3']);
  // A committed review of the same branch has nothing of its own yet: no parent is offered.
  const committed = await engine().open({ dir: repo.dir, head: 'feature-c' });
  assert.deepEqual(options(committed), ['*origin/main default 2']);
  repo.cleanup();
});
