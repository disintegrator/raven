import { randomUUID } from 'node:crypto';
import { copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FileStatus, LineRange } from '@paseo-review/protocol';
import { git, gitText } from './exec.ts';
import { parsePatch } from './patch.ts';
import { gitPath, type Repo } from './repo.ts';

export interface RawEntry {
  status: FileStatus;
  path: string;
  oldPath?: string;
  oldBlob?: string;
  newBlob?: string;
  oldMode: string;
  newMode: string;
}

export interface FileDiff extends RawEntry {
  additions: number;
  deletions: number;
  binary: boolean;
  /** Exactly which lines changed, from a diff with context (see parsePatch). */
  added: LineRange[];
  removed: LineRange[];
}

// Flags shared by every diff call so --raw, --numstat and -U0 list the same files in the same order,
// whatever diff.relative, diff.orderFile or diff.external the user has configured.
export const DIFF_FLAGS = ['-M', '--no-relative', '-O/dev/null', '--no-ext-diff', '--no-color'];

const STATUS: Record<string, FileStatus> = {
  A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'typechange', U: 'modified', X: 'modified',
};

const isNull = (sha: string | undefined) => !sha || /^0+$/.test(sha);

export async function diffRaw(repo: Repo, from: string, to: string): Promise<RawEntry[]> {
  const out = await gitText(['diff', '--raw', '--no-abbrev', '-z', ...DIFF_FLAGS, from, to], { cwd: repo.root });
  const parts = out.split('\0');
  const entries: RawEntry[] = [];
  for (let i = 0; i < parts.length - 1; ) {
    const meta = parts[i++]!;
    if (!meta.startsWith(':')) continue;
    const [oldMode = '', newMode = '', oldBlob, newBlob, code = 'M'] = meta.slice(1).split(' ');
    const status = STATUS[code[0]!] ?? 'modified';
    const twoPaths = code[0] === 'R' || code[0] === 'C';
    const oldPath = twoPaths ? parts[i++] : undefined;
    const path = parts[i++]!;
    entries.push({
      status, path, oldMode, newMode,
      ...(oldPath !== undefined ? { oldPath } : {}),
      ...(isNull(oldBlob) ? {} : { oldBlob: oldBlob! }),
      ...(isNull(newBlob) ? {} : { newBlob: newBlob! }),
    });
  }
  return entries;
}

export async function diffNumstat(repo: Repo, from: string, to: string): Promise<Map<string, { additions: number; deletions: number; binary: boolean }>> {
  const out = await gitText(['diff', '--numstat', '-z', ...DIFF_FLAGS, from, to], { cwd: repo.root });
  const parts = out.split('\0');
  const stats = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  for (let i = 0; i < parts.length - 1; ) {
    const head = parts[i++]!;
    const t1 = head.indexOf('\t');
    const t2 = head.indexOf('\t', t1 + 1);
    if (t1 < 0 || t2 < 0) continue;
    const add = head.slice(0, t1);
    const del = head.slice(t1 + 1, t2);
    let path = head.slice(t2 + 1);
    if (path === '') {
      i++; // the old path of a rename or copy
      path = parts[i++]!;
    }
    stats.set(path, { additions: add === '-' ? 0 : Number(add), deletions: del === '-' ? 0 : Number(del), binary: add === '-' });
  }
  return stats;
}

/** Every changed file between two tree-ishes, with line counts and exact changed lines. */
export async function diffFiles(repo: Repo, from: string, to: string): Promise<FileDiff[]> {
  const [raw, stats, patchText] = await Promise.all([
    diffRaw(repo, from, to),
    diffNumstat(repo, from, to),
    gitText(['diff', '-U3', '--src-prefix=a/', '--dst-prefix=b/', ...DIFF_FLAGS, from, to], { cwd: repo.root }),
  ]);
  const patches = parsePatch(patchText);
  if (patches.length !== raw.length) {
    throw new Error(`git listed ${raw.length} changed files but printed ${patches.length} patches between ${from} and ${to}`);
  }
  return raw.map((entry, i) => {
    const stat = stats.get(entry.path) ?? { additions: 0, deletions: 0, binary: false };
    const patch = patches[i]!;
    return { ...entry, additions: stat.additions, deletions: stat.deletions, binary: stat.binary || patch.binary, added: patch.added, removed: patch.removed };
  });
}

/**
 * Snapshots the working tree, untracked files included, as a tree object. Works on a copy of the
 * index, so the user's index and staged changes are untouched. Blobs are written to the object store,
 * as `git stash create` would.
 */
export async function snapshotWorktree(repo: Repo): Promise<string> {
  const index = join(tmpdir(), `paseo-review-index-${process.pid}-${randomUUID()}`);
  try {
    await copyFile(await gitPath(repo, 'index'), index).catch(() => {});
    const env = { GIT_INDEX_FILE: index };
    await git(['add', '--all', '--', ':/'], { cwd: repo.root, env });
    return (await gitText(['write-tree'], { cwd: repo.root, env })).trim();
  } finally {
    await rm(index, { force: true });
  }
}

export async function mergeBase(repo: Repo, a: string, b: string): Promise<string> {
  const out = await gitText(['merge-base', a, b], { cwd: repo.root, okCodes: [1] });
  if (!out.trim()) throw new Error(`${a} and ${b} share no history`);
  return out.trim();
}
