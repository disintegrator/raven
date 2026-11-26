// The history of existing code, read from git at fixed commits: which commit last changed each line
// (blame), the commits that shaped a range of lines (log -L), and one commit's details. Answers at a
// fixed commit never change, so callers can cache them for as long as they like.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CommitBrief, CommitDetail, FileBlame, HistoryEntry, LineHistory } from '@paseo-review/protocol';
import { diffNumstat } from '../git/changeset.ts';
import { gitText } from '../git/exec.ts';
import type { Repo } from '../git/repo.ts';

/** A commit changing at least this many files is a sweeping change: a rename, a formatter, a migration. */
export const SWEEPING_FILES = 400;
/** Changes read for one history; older ones are reported as truncated. */
const MAX_ENTRIES = 50;
const MAX_FILES = 200;

/** "feat: add x (#12)" is pull request 12; so is "Merge pull request #12 from a/b". */
export function parseSubject(raw: string): { subject: string; pr?: number } {
  const squash = /^(.*?)\s*\(#(\d+)\)\s*$/.exec(raw);
  if (squash) return { subject: squash[1]!, pr: Number(squash[2]) };
  const merge = /^Merge pull request #(\d+)\b/.exec(raw);
  return merge ? { subject: raw, pr: Number(merge[1]) } : { subject: raw };
}

const brief = (sha: string, rawSubject: string, time: number): CommitBrief => ({ sha, ...parseSubject(rawSubject), time });

/**
 * Which commit last changed each line of `path` at `commit`. Whitespace-only changes are passed over
 * (-w), so a reindent does not hide the change that wrote the line. The repository's
 * .git-blame-ignore-revs is honoured; if git rejects it, blame runs again without any ignore list.
 */
export async function blameFile(repo: Repo, commit: string, path: string): Promise<FileBlame> {
  const ignoreFile = join(repo.root, '.git-blame-ignore-revs');
  const base = ['blame', '--porcelain', '-w', '--root'];
  // No --end-of-options: blame then reads the path after -- as a revision. The commit is a full sha.
  const tail = [commit, '--', path];
  let out: string;
  try {
    out = await gitText([...base, ...(existsSync(ignoreFile) ? ['--ignore-revs-file', ignoreFile] : []), ...tail], { cwd: repo.root });
  } catch {
    out = await gitText([...base, '--ignore-revs-file=', ...tail], { cwd: repo.root });
  }
  const shaOf: string[] = [];
  const meta = new Map<string, { subject: string; time: number; boundary: boolean }>();
  let sha = '';
  let line = 0;
  for (const text of out.split('\n')) {
    if (text.startsWith('\t')) {
      shaOf[line] = sha;
      continue;
    }
    const header = /^([0-9a-f]{40,64}) \d+ (\d+)(?: \d+)?$/.exec(text);
    if (header) {
      sha = header[1]!;
      line = Number(header[2]);
      if (!meta.has(sha)) meta.set(sha, { subject: '', time: 0, boundary: false });
      continue;
    }
    const m = meta.get(sha);
    if (!m) continue;
    if (text.startsWith('summary ')) m.subject = text.slice(8);
    else if (text.startsWith('author-time ')) m.time = Number(text.slice(12));
    else if (text === 'boundary') m.boundary = true;
  }
  const runs: FileBlame['runs'] = [];
  for (let n = 1; n < shaOf.length; n++) {
    const s = shaOf[n];
    if (!s) continue;
    const last = runs.at(-1);
    if (last && last.sha === s && last.end === n - 1) last.end = n;
    else runs.push({ start: n, end: n, sha: s });
  }
  const commits: FileBlame['commits'] = {};
  let boundary: string | undefined;
  for (const [s, m] of meta) {
    commits[s] = brief(s, m.subject, m.time);
    if (m.boundary) boundary = s;
  }
  return { at: commit, runs, commits, ...(boundary ? { boundary } : {}) };
}

/** Revisions the repository asks blame to pass over, from .git-blame-ignore-revs at `commit`. */
export async function ignoredRevs(repo: Repo, commit: string): Promise<Set<string>> {
  const text = await gitText(['show', `${commit}:.git-blame-ignore-revs`], { cwd: repo.root }).catch(() => '');
  return new Set(text.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter((l) => /^[0-9a-f]{7,64}$/.test(l)));
}

/**
 * The commits that shaped lines `start` to `end` of `path` at `commit`, newest first, each with its
 * diff of those lines (`git log -L`, which follows the lines through edits and renames).
 */
export async function lineHistory(repo: Repo, commit: string, path: string, start: number, end: number, opts: { ignored?: Set<string>; sweepingFiles?: number } = {}): Promise<LineHistory> {
  const out = await gitText(
    ['log', '--no-color', `-n${MAX_ENTRIES + 1}`, '--format=%x1e%H%x1f%at%x1f%s', '-L', `${start},${end}:${path}`, '--end-of-options', commit],
    { cwd: repo.root },
  );
  const chunks = out.split('\x1e').slice(1);
  const parsed = chunks.slice(0, MAX_ENTRIES).map((chunk) => {
    const nl = chunk.indexOf('\n');
    const [sha = '', time = '0', subject = ''] = (nl < 0 ? chunk : chunk.slice(0, nl)).split('\x1f');
    const diff: string[] = [];
    let additions = 0;
    let deletions = 0;
    let inHunk = false;
    for (const l of nl < 0 ? [] : chunk.slice(nl + 1).split('\n')) {
      if (l.startsWith('diff --git ')) inHunk = false;
      else if (l.startsWith('@@')) {
        inHunk = true;
        diff.push(l);
      } else if (inHunk && (l.startsWith('+') || l.startsWith('-') || l.startsWith(' '))) {
        if (l.startsWith('+')) additions++;
        else if (l.startsWith('-')) deletions++;
        diff.push(l);
      }
    }
    return { commit: brief(sha, subject, Number(time)), additions, deletions, diff };
  });
  const files = await filesChanged(repo, parsed.map((p) => p.commit.sha));
  const sweeping = opts.sweepingFiles ?? SWEEPING_FILES;
  const entries: HistoryEntry[] = parsed.map((p) => {
    const n = files.get(p.commit.sha) ?? 0;
    return { ...p, files: n, sweeping: n >= sweeping, ignored: !!opts.ignored && [...opts.ignored].some((r) => p.commit.sha.startsWith(r)) };
  });
  return { path, start, end, entries, truncated: chunks.length > MAX_ENTRIES };
}

/** How many files each commit changed, in one git call. Names only: no file contents are diffed. */
async function filesChanged(repo: Repo, shas: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!shas.length) return counts;
  const out = await gitText(['log', '--no-walk=unsorted', '--format=%x1e%H', '--name-only', '--no-renames', ...shas], { cwd: repo.root });
  for (const chunk of out.split('\x1e').slice(1)) {
    const [sha = '', ...rest] = chunk.split('\n');
    counts.set(sha.trim(), rest.filter((l) => l.trim()).length);
  }
  return counts;
}

export interface GitHubHome {
  host: string;
  owner: string;
  name: string;
}

/** One commit: its message, author, and the files it changed against its first parent. */
export async function commitDetail(repo: Repo, rev: string, github?: GitHubHome): Promise<CommitDetail> {
  const cwd = repo.root;
  const sha = (await gitText(['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`], { cwd })).trim();
  const meta = await gitText(['show', '-s', '--format=%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b', '--end-of-options', sha], { cwd });
  const [parents = '', name = '', email = '', time = '0', subject = '', ...body] = meta.split('\x1f');
  const parentList = parents.trim().split(/\s+/).filter(Boolean);
  const from = parentList[0] ?? (await gitText(['hash-object', '-t', 'tree', '/dev/null'], { cwd })).trim();
  const stats = [...(await diffNumstat(repo, from, sha))];
  const b = brief(sha, subject, Number(time));
  const web = github ? `https://${github.host}/${github.owner}/${github.name}` : undefined;
  return {
    ...b,
    body: body.join('\x1f').trim(),
    author: { name, email },
    parents: parentList,
    files: stats.slice(0, MAX_FILES).map(([path, s]) => ({ path, additions: s.additions, deletions: s.deletions })),
    filesTotal: stats.length,
    ...(web ? { url: `${web}/commit/${sha}` } : {}),
    ...(web && b.pr ? { prUrl: `${web}/pull/${b.pr}` } : {}),
  };
}
