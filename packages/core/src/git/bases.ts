// Which bases a change could be reviewed against. A change that does not sit directly on the default
// branch (a pull request into another branch, a branch built on another branch) gets both offered:
// against its own base the review shows only its own work; against the default branch, everything.
import type { BaseOption, Totals } from '@paseo-review/protocol';
import { DIFF_FLAGS } from './changeset.ts';
import { gitText } from './exec.ts';
import type { Repo } from './repo.ts';

/** The merge base of two commit-ishes, or undefined when either is missing or they share no history. */
export async function mergeBaseOf(repo: Repo, a: string, b: string): Promise<string | undefined> {
  const out = await gitText(['merge-base', a, b], { cwd: repo.root, okCodes: [1] }).catch(() => '');
  return out.trim() || undefined;
}

/** `git merge-base --is-ancestor`: exit 0 means yes, 1 means no. */
export async function isAncestor(repo: Repo, a: string, b: string): Promise<boolean> {
  try {
    await gitText(['merge-base', '--is-ancestor', a, b], { cwd: repo.root });
    return true;
  } catch {
    return false;
  }
}

/** Files and lines between two tree-ishes, counted as the change set counts them. */
export async function shortstat(repo: Repo, from: string, to: string): Promise<Totals> {
  const out = await gitText(['diff', '--shortstat', ...DIFF_FLAGS, from, to], { cwd: repo.root });
  const n = (re: RegExp) => Number(re.exec(out)?.[1] ?? 0);
  return { files: n(/(\d+) files? changed/), additions: n(/(\d+) insertions?\(\+\)/), deletions: n(/(\d+) deletions?\(-\)/) };
}

export interface ParentInput {
  headCommit: string;
  /** The head as the host named it: a branch, a commit, HEAD or WORKTREE. */
  head: string;
  worktree: boolean;
  defaultRef: string;
}

/**
 * The nearest branch this change builds on: another branch whose tip is in the head's first-parent
 * history, after the point where it left the default branch. One `git log`, newest first. The head's
 * own branch, its upstream and same-named branches on other remotes are copies of this work, not bases.
 */
export async function findParent(repo: Repo, input: ParentInput): Promise<string | undefined> {
  const cwd = repo.root;
  const stop = await mergeBaseOf(repo, input.defaultRef, input.headCommit);
  if (!stop) return undefined;
  const remotes = (await gitText(['remote'], { cwd })).split('\n').map((r) => r.trim()).filter(Boolean);
  const isRemote = (ref: string) => remotes.some((r) => ref.startsWith(`${r}/`));
  const branchName = (ref: string) => {
    const remote = remotes.find((r) => ref.startsWith(`${r}/`));
    return remote ? ref.slice(remote.length + 1) : ref;
  };
  const own = input.worktree || input.head === 'HEAD'
    ? (await gitText(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd, okCodes: [1, 128] })).trim()
    : input.head;
  const upstream = own && !isRemote(own)
    ? (await gitText(['rev-parse', '--abbrev-ref', '--end-of-options', `${own}@{upstream}`], { cwd, okCodes: [128] }).catch(() => '')).trim()
    : '';
  const ignored = (ref: string) =>
    ref === 'HEAD' || ref.endsWith('/HEAD') || ref === input.defaultRef || ref === upstream || (!!own && branchName(ref) === branchName(own));

  const log = await gitText(
    ['log', '--first-parent', '--max-count=1000', '--format=%H%x09%D', '--decorate-refs=refs/heads/', '--decorate-refs=refs/remotes/', `${stop}..${input.headCommit}`],
    { cwd },
  );
  for (const [i, line] of log.split('\n').filter(Boolean).entries()) {
    // A branch at the head commit is the same work, except under uncommitted changes, which build on it.
    if (i === 0 && !input.worktree) continue;
    const refs = (line.split('\t')[1] ?? '')
      .split(',')
      .map((d) => d.trim().replace(/^HEAD -> /, ''))
      .filter((d) => d && !d.startsWith('tag: ') && !ignored(d));
    // Prefer a remote-tracking branch: it is what a pull request would target.
    if (refs.length) return refs.find(isRemote) ?? refs[0];
  }
  return undefined;
}

export interface BaseInputs extends Omit<ParentInput, 'defaultRef'> {
  /** What the change is: the head commit's tree, or a working-tree snapshot. */
  headTree: string;
  /** The base in use and what the review contains against it. */
  current: { ref: string; mergeBase: string; total: Totals };
  /** The host's base, and why it asked for it. */
  requested?: { ref: string; why?: string };
  defaultRef?: string;
}

/** The bases worth offering, the current one included, each with what the review would contain. */
export async function baseOptions(repo: Repo, input: BaseInputs): Promise<BaseOption[]> {
  const { current, requested, defaultRef } = input;
  const candidates: Array<Pick<BaseOption, 'ref' | 'kind' | 'why'>> = [];
  const add = (ref: string | undefined, kind: BaseOption['kind'], why: string) => {
    if (ref && !candidates.some((c) => c.ref === ref)) candidates.push({ ref, kind, why });
  };
  add(requested?.ref, 'requested', requested?.why ?? 'the base asked for');
  // A pull request into another branch already names what it builds on; look only when nothing
  // more specific than the default branch was asked for.
  if (defaultRef && (!requested || requested.ref === defaultRef)) {
    add(await findParent(repo, { ...input, defaultRef }), 'parent', 'the branch this one builds on');
  }
  add(defaultRef, 'default', 'the default branch');
  if (!candidates.some((c) => c.ref === current.ref)) candidates.unshift({ ref: current.ref, kind: 'chosen', why: 'the base chosen for this review' });

  const located = await Promise.all(candidates.map(async (c) => ({
    ...c,
    mergeBase: c.ref === current.ref ? current.mergeBase : await mergeBaseOf(repo, c.ref, input.headCommit),
  })));
  // Two names for one starting point offer nothing different: keep the one in use, else the first.
  const kept = located.filter((c, i) => c.mergeBase && (c.ref === current.ref
    || !located.some((o, j) => o.mergeBase === c.mergeBase && (o.ref === current.ref || j < i))));
  const all = await Promise.all(kept.map(async (c): Promise<BaseOption> => ({
    ref: c.ref,
    kind: c.kind,
    why: c.why,
    mergeBase: c.mergeBase!,
    onDefault: !defaultRef || c.ref === defaultRef || (await isAncestor(repo, c.mergeBase!, defaultRef)),
    total: c.ref === current.ref ? current.total : await shortstat(repo, c.mergeBase!, input.headTree),
    current: c.ref === current.ref,
  })));
  // A base the change is already part of (a merged commit against today's main) has nothing to review.
  return all.filter((o) => o.current || o.total.files > 0);
}
