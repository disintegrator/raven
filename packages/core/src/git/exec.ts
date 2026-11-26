import { spawn } from 'node:child_process';

export interface GitOptions {
  cwd: string;
  input?: string | Buffer;
  env?: Record<string, string | undefined>;
  /** -c key=value pairs, placed before the subcommand. */
  config?: Record<string, string>;
  /** Use this git dir instead of discovering one from cwd. */
  gitDir?: string;
  /** Exit codes that are not failures, for example 1 from `git config --get` on a missing key. */
  okCodes?: number[];
}

export class GitError extends Error {
  readonly args: string[];
  readonly code: number | null;
  readonly stderr: string;
  constructor(args: string[], code: number | null, stderr: string) {
    const tail = stderr.trim().split('\n').slice(-3).join(' | ');
    super(`git ${args.join(' ')} exited with ${code}${tail ? `: ${tail}` : ''}`);
    this.name = 'GitError';
    this.args = args;
    this.code = code;
    this.stderr = stderr;
  }
}

// Stable, machine-readable output whatever the user's environment says. GIT_OPTIONAL_LOCKS=0 stops
// read-only commands from refreshing the user's index behind their back.
const FIXED_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' };

/** Runs git and resolves with stdout. Rejects with GitError on a failing exit code. */
export function git(args: string[], opts: GitOptions): Promise<Buffer> {
  const pre = ['-c', 'core.quotepath=off'];
  for (const [key, value] of Object.entries(opts.config ?? {})) pre.push('-c', `${key}=${value}`);
  if (opts.gitDir) pre.push('--git-dir', opts.gitDir);
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...pre, ...args], {
      cwd: opts.cwd,
      env: { ...process.env, ...FIXED_ENV, ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 || (code !== null && opts.okCodes?.includes(code))) resolve(Buffer.concat(out));
      else reject(new GitError(args, code, Buffer.concat(err).toString('utf8')));
    });
    child.stdin.on('error', () => {}); // git may exit before reading all of stdin
    child.stdin.end(opts.input ?? '');
  });
}

export async function gitText(args: string[], opts: GitOptions): Promise<string> {
  return (await git(args, opts)).toString('utf8');
}
