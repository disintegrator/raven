// Pull request titles and descriptions from GitHub, through the gh command the user is signed in to.
// Cached on disk: a merged or closed pull request rarely changes, an open one is read again hourly.
// A failure is remembered for a few minutes, so an offline machine does not wait on every click.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { PullRequestInfo } from '@paseo-review/protocol';
import { gitText } from '../git/exec.ts';
import type { Repo } from '../git/repo.ts';
import type { GitHubHome } from './git.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function cacheRoot(): string {
  return join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'paseo-review');
}

/** The GitHub repository a remote URL names, in its https, ssh and scp-like forms. */
export function githubHomeOf(url: string): GitHubHome | undefined {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/:]+@)(github\.com)[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? { host: m[1]!, owner: m[2]!, name: m[3]! } : undefined;
}

/** The repository's home on GitHub: origin's URL or, when origin is a local clone, that clone's origin. */
export async function githubHome(repo: Repo): Promise<GitHubHome | undefined> {
  const originOf = async (cwd: string) => (await gitText(['remote', 'get-url', 'origin'], { cwd, okCodes: [2, 128] }).catch(() => '')).trim();
  const url = await originOf(repo.root);
  const home = githubHomeOf(url);
  if (home || !/^(\/|file:\/\/)/.test(url)) return home;
  return githubHomeOf(await originOf(url.replace(/^file:\/\//, '')));
}

/** Runs gh with arguments and a time limit; resolves with its output or rejects with a readable reason. */
export type GhRun = (args: string[], timeoutMs: number) => Promise<string>;

export const runGh: GhRun = (args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const env = { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
    execFile('gh', args, { timeout: timeoutMs, maxBuffer: 8 << 20, env }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const e = err as NodeJS.ErrnoException & { killed?: boolean };
      reject(new Error(
        e.code === 'ENOENT' ? 'the GitHub CLI (gh) is not installed where the review runs'
          : e.killed ? `GitHub did not answer within ${Math.round(timeoutMs / 1000)} seconds`
            : /auth login|not logged in/i.test(stderr) ? 'the GitHub CLI is not signed in (run gh auth login)'
              : stderr.trim().split('\n')[0] || e.message,
      ));
    });
  });

interface Cached {
  fetchedAt: number;
  pr: PullRequestInfo;
}

export class PullRequests {
  private readonly failures = new Map<string, { at: number; reason: string }>();
  private readonly pending = new Map<string, Promise<PullRequestInfo>>();
  private readonly root: string;
  private readonly gh: GhRun;

  constructor(root: string = cacheRoot(), gh: GhRun = runGh) {
    this.root = root;
    this.gh = gh;
  }

  async get(home: GitHubHome, number: number): Promise<{ pr?: PullRequestInfo; unavailable?: string }> {
    const key = `${home.host}/${home.owner}/${home.name}#${number}`;
    const file = join(this.root, 'github', home.host, home.owner, home.name, `pr-${number}.json`);
    const cached = await readFile(file, 'utf8').then((t) => JSON.parse(t) as Cached).catch(() => undefined);
    if (cached && Date.now() - cached.fetchedAt < (cached.pr.state === 'OPEN' ? HOUR : 30 * DAY)) return { pr: cached.pr };
    const failed = this.failures.get(key);
    if (failed && Date.now() - failed.at < 3 * MINUTE) return cached ? { pr: cached.pr } : { unavailable: failed.reason };
    let fetching = this.pending.get(key);
    if (!fetching) {
      fetching = this.fetch(home, number).finally(() => this.pending.delete(key));
      this.pending.set(key, fetching);
    }
    try {
      const pr = await fetching;
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ fetchedAt: Date.now(), pr } satisfies Cached));
      await rename(tmp, file);
      return { pr };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.failures.set(key, { at: Date.now(), reason });
      // An old copy beats nothing.
      return cached ? { pr: cached.pr } : { unavailable: reason };
    }
  }

  private async fetch(home: GitHubHome, number: number): Promise<PullRequestInfo> {
    const repo = `${home.host === 'github.com' ? '' : `${home.host}/`}${home.owner}/${home.name}`;
    const out = await this.gh(['pr', 'view', String(number), '--repo', repo, '--json', 'number,title,body,url,author,state,mergedAt'], 15_000);
    const j = JSON.parse(out) as { number: number; title: string; body?: string; url: string; author?: { login?: string }; state: string; mergedAt?: string | null };
    return {
      number: j.number, title: j.title, body: j.body ?? '', url: j.url, state: j.state,
      ...(j.author?.login ? { author: j.author.login } : {}),
      ...(j.mergedAt ? { mergedAt: j.mergedAt } : {}),
    };
  }
}
