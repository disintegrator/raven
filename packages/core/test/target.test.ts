// What to review in a folder, worked out from git and the branch's pull request, for hosts that are
// given only the folder. GitHub is a stand-in function here.
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { test } from 'node:test';
import { reviewIdFor, targetFor } from '../src/target.ts';
import { fixture } from './fixture.ts';

function repository(remote?: string) {
  const repo = fixture();
  repo.commit('first', { 'a.txt': 'one\n' });
  repo.git('checkout', '--quiet', '-b', 'feature/widgets');
  repo.commit('second', { 'a.txt': 'two\n' });
  if (remote) repo.git('remote', 'add', 'origin', remote);
  return repo;
}
const pr = JSON.stringify({ number: 12, title: 'Add widgets', baseRefName: 'main', state: 'OPEN' });

test('a review is saved under its pull request, else its branch, in every host', () => {
  assert.equal(reviewIdFor({ pullRequest: 12, branch: 'feature' }), 'pr-12');
  assert.equal(reviewIdFor({ branch: 'feature' }), 'branch-feature');
  assert.equal(reviewIdFor({ pullRequest: null, branch: null }), undefined);
});

test("the branch's pull request gives the base, the title and the name of the review", async () => {
  const repo = repository('git@github.com:acme/widgets.git');
  const asked: string[][] = [];
  const gh = async (args: string[]) => { asked.push(args); return pr; };
  const target = await targetFor(repo.dir, { gh });
  assert.deepEqual(asked, [['pr', 'view', 'feature/widgets', '--repo', 'acme/widgets', '--json', 'number,title,baseRefName,state']]);
  // The base branch is only known by its own name here: nothing was fetched from origin.
  assert.deepEqual(target, { dir: repo.dir, base: 'main', baseReason: "the pull request's base", reviewId: 'pr-12', title: 'Add widgets', pullRequest: 12 });
  // Once origin's copy of it exists, that is the base: it is what the pull request will merge into.
  repo.git('update-ref', 'refs/remotes/origin/main', repo.git('rev-parse', 'main'));
  assert.equal((await targetFor(repo.dir, { gh })).base, 'origin/main');
  // A base the caller chose wins, and still the review is the pull request's.
  assert.deepEqual(await targetFor(repo.dir, { gh, base: 'main~0', baseReason: 'the base given with --base' }), {
    dir: repo.dir, base: 'main~0', baseReason: 'the base given with --base', reviewId: 'pr-12', title: 'Add widgets', pullRequest: 12,
  });
});

test('with no pull request to be found, the review is the branch, against the default base', async () => {
  const repo = repository('https://github.com/acme/widgets');
  const failing = async () => { throw new Error('no pull requests found for branch "feature/widgets"'); };
  assert.deepEqual(await targetFor(repo.dir, { gh: failing }), { dir: repo.dir, reviewId: 'branch-feature/widgets', title: 'feature/widgets' });
  const garbled = async () => 'not json';
  assert.equal((await targetFor(repo.dir, { gh: garbled })).reviewId, 'branch-feature/widgets');
});

test('GitHub is asked only about a branch of a repository that lives there, and only when wanted', async () => {
  let asked = 0;
  const gh = async () => { asked++; return pr; };
  // No origin, or one that is not GitHub.
  assert.equal((await targetFor(repository().dir, { gh })).reviewId, 'branch-feature/widgets');
  assert.equal((await targetFor(repository('git@gitlab.com:acme/widgets.git').dir, { gh })).pullRequest, undefined);
  // Told not to ask.
  assert.equal((await targetFor(repository('git@github.com:acme/widgets.git').dir, { gh, pullRequests: false })).pullRequest, undefined);
  // No branch checked out: there is nothing to ask about, and the review has no name to be saved under.
  const detached = repository('git@github.com:acme/widgets.git');
  detached.git('checkout', '--quiet', '--detach');
  assert.deepEqual(await targetFor(detached.dir, { gh }), { dir: detached.dir, title: basename(detached.dir) });
  assert.equal(asked, 0);
});
