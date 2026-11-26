import type { PluginHandlerContext } from '@getpaseo/plugin/server';
import { gitText } from './git.ts';

/** The parts of Paseo's workspace snapshot this plugin reads. */
interface WorkspaceSnapshot {
  workspaceDirectory?: string | null;
  name?: string | null;
  gitRuntime?: { currentBranch?: string | null } | null;
  githubRuntime?: { pullRequest?: { number?: number | null; title?: string | null; baseRefName?: string | null } | null } | null;
}

export interface ReviewTarget {
  dir: string;
  base?: string;
  baseReason?: string;
  reviewId?: string;
  title: string;
  pullRequest?: number;
}

/**
 * What to review in a workspace: its directory, the pull request's base branch when there is one,
 * and a review name that stays the same whether the agent's work is committed or not.
 */
export async function reviewTarget(paseo: PluginHandlerContext['paseo'], workspaceId: string): Promise<ReviewTarget> {
  const handle = paseo.workspaces.ref(workspaceId);
  const snapshot = ((await handle.refresh()) ?? handle.current()) as WorkspaceSnapshot | null;
  const dir = snapshot?.workspaceDirectory ?? handle.directory;
  if (!dir) throw new Error('This workspace has no directory to review.');
  const pr = snapshot?.githubRuntime?.pullRequest;
  const branch = snapshot?.gitRuntime?.currentBranch ?? undefined;
  let base: string | undefined;
  if (pr?.baseRefName) {
    const remote = `origin/${pr.baseRefName}`;
    const exists = await gitText(['rev-parse', '--verify', '--quiet', `${remote}^{commit}`], dir).catch(() => '');
    base = exists.trim() ? remote : pr.baseRefName;
  }
  const title = pr?.title ?? branch ?? snapshot?.name ?? dir;
  return {
    dir,
    ...(base ? { base, baseReason: "the pull request's base" } : {}),
    ...(pr?.number ? { reviewId: `pr-${pr.number}`, pullRequest: pr.number } : branch ? { reviewId: `branch-${branch}` } : {}),
    title,
  };
}
