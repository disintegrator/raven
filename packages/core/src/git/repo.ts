import { realpath } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { gitText } from './exec.ts';

export interface Repo {
  /** The worktree root. */
  root: string;
  /** This worktree's git dir. */
  gitDir: string;
  /** The git dir shared by every worktree of the repository. */
  commonDir: string;
  objectFormat: string;
}

export async function openRepo(dir: string): Promise<Repo> {
  const out = await gitText(['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir', '--show-object-format'], { cwd: dir });
  const [root, gitDir, commonDir, objectFormat] = out.trim().split('\n');
  if (!root || !gitDir || !commonDir) throw new Error(`${dir} is not inside a git worktree`);
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(dir, p));
  return {
    root: await realpath(root),
    gitDir: await realpath(abs(gitDir)),
    commonDir: await realpath(abs(commonDir)),
    objectFormat: objectFormat || 'sha1',
  };
}

/** Resolves a commit-ish to a full commit id, or throws with a readable message. */
export async function resolveCommit(repo: Repo, rev: string): Promise<string> {
  try {
    return (await gitText(['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`], { cwd: repo.root })).trim();
  } catch {
    throw new Error(`"${rev}" is not a commit in ${repo.root}`);
  }
}

export async function treeOf(repo: Repo, commit: string): Promise<string> {
  return (await gitText(['rev-parse', '--verify', `${commit}^{tree}`], { cwd: repo.root })).trim();
}

/** The branch a change is usually reviewed against: origin's default branch, else main or master. */
export async function defaultBaseRef(repo: Repo): Promise<string> {
  const head = await gitText(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], { cwd: repo.root, okCodes: [1, 128] });
  if (head.trim()) return head.trim().replace(/^refs\/remotes\//, '');
  for (const candidate of ['origin/main', 'origin/master', 'main', 'master']) {
    const found = await gitText(['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`], { cwd: repo.root, okCodes: [1] });
    if (found.trim()) return candidate;
  }
  throw new Error(`No base branch found in ${repo.root}. Name one with --base.`);
}

/** Path of a file inside the git dir, as git resolves it for this worktree (info/attributes is shared). */
export async function gitPath(repo: Repo, name: string): Promise<string> {
  const p = (await gitText(['rev-parse', '--git-path', name], { cwd: repo.root })).trim();
  return isAbsolute(p) ? p : resolve(repo.root, p);
}
