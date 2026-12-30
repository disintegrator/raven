// What to review in a folder, for a host that is given nothing but the folder: the pull request of
// the checked-out branch gives the base, the title and the name the review is saved under. Paseo
// hands its plugin the same facts from its workspace; every other host gets them here.
import { basename } from 'node:path';
import { gitText } from './git/exec.ts';
import { openRepo } from './git/repo.ts';
import { githubHome, runGh, type GhRun } from './history/github.ts';

export interface ReviewTarget {
  dir: string;
  /** The branch to review against, when the pull request or the caller names one. */
  base?: string;
  /** Why that base, for the review to say: "the pull request's base". */
  baseReason?: string;
  /** The name the review is saved under. */
  reviewId?: string;
  title: string;
  pullRequest?: number;
}

/**
 * The name a review is saved under: the pull request when there is one, else the branch. Every host
 * uses this, so a review begun in one is carried on in another, committed or not.
 */
export function reviewIdFor(input: { pullRequest?: number | null; branch?: string | null }): string | undefined {
  return input.pullRequest ? `pr-${input.pullRequest}` : input.branch ? `branch-${input.branch}` : undefined;
}

export interface TargetOptions {
  /** A base the caller chose; it wins over the pull request's. */
  base?: string;
  baseReason?: string;
  /** Runs the gh command; tests replace it. */
  gh?: GhRun;
  /** False to not ask GitHub about the branch. */
  pullRequests?: boolean;
}

interface BranchPullRequest {
  number?: number;
  title?: string;
  baseRefName?: string;
  state?: string;
}

/** How long GitHub is given to say whether the branch has a pull request, before the review opens without. */
const PR_LOOKUP_MS = 8000;

export async function targetFor(dir: string, options: TargetOptions = {}): Promise<ReviewTarget> {
  const repo = await openRepo(dir);
  const head = (await gitText(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repo.root, okCodes: [128] })).trim();
  const branch = head && head !== 'HEAD' ? head : undefined;
  let pr: BranchPullRequest | undefined;
  if (branch && options.pullRequests !== false) {
    // Only a repository that lives on GitHub is asked about, and a failure only means no pull request is known.
    const home = await githubHome(repo).catch(() => undefined);
    if (home) {
      try {
        const out = await (options.gh ?? runGh)(['pr', 'view', branch, '--repo', `${home.owner}/${home.name}`, '--json', 'number,title,baseRefName,state'], PR_LOOKUP_MS);
        pr = JSON.parse(out) as BranchPullRequest;
      } catch {
        pr = undefined;
      }
    }
  }
  let base = options.base;
  let baseReason = options.base ? options.baseReason : undefined;
  if (!base && pr?.baseRefName) {
    const remote = `origin/${pr.baseRefName}`;
    const exists = await gitText(['rev-parse', '--verify', '--quiet', `${remote}^{commit}`], { cwd: repo.root, okCodes: [1] }).catch(() => '');
    base = exists.trim() ? remote : pr.baseRefName;
    baseReason = "the pull request's base";
  }
  const reviewId = reviewIdFor({ pullRequest: pr?.number, branch });
  return {
    dir: repo.root,
    ...(base ? { base, ...(baseReason ? { baseReason } : {}) } : {}),
    ...(reviewId ? { reviewId } : {}),
    title: pr?.title ?? branch ?? basename(repo.root),
    ...(pr?.number ? { pullRequest: pr.number } : {}),
  };
}
