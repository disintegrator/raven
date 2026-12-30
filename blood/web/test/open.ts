// A checkout with one of each kind of change, the launcher on it with a review of its own, and Chrome.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const raven = join(import.meta.dir, '../../out/raven');

export function checkout() {
  const dir = mkdtempSync(join(tmpdir(), 'raven-web-'));
  const repo = join(dir, 'repo');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'pipe' });
  const put = (path: string, text: string | Buffer) => { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); };
  mkdirSync(repo);
  git('init', '-q');
  const greet = (word: string, extra = '') => `package greet

// Hello greets somebody.
func Hello(name string) string {
\treturn "${word}, " + name
}

func Untouched() int {
\treturn 1
}

func Shout(name string) string {
\treturn Hello(name) + "${extra}!"
}
`;
  put('greet/greet.go', greet('Hi'));
  put('greet/old.go', 'package greet\n\nfunc Old() {}\n');
  put('docs/a long folder name/moved.md', '# Moved\n\nOne\nTwo\nThree\nFour\n');
  const lines = Array.from({ length: 4000 }, (_, i) => `row ${i + 1}: the quick brown fox`);
  put('data/large.txt', `${lines.join('\n')}\n`);
  git('add', '.');
  git('commit', '-qm', 'base');
  put('greet/greet.go', greet('Hello', '!'));
  rmSync(join(repo, 'greet/old.go'));
  renameSync(join(repo, 'docs/a long folder name/moved.md'), join(repo, 'docs/moved.md'));
  put('web/page.html', `<script>document.title = 'owned'</script>\n<b>é 漢字 name</b>\n${'long '.repeat(80)}end\n`);
  put('logo.png', Buffer.from([0x89, 0x50, 0, 1, 2, 3]));
  put('data/large.txt', `${lines.map((l, i) => (i === 9 || i === 3000 ? `${l} jumps` : l)).join('\n')}\n`);
  return { dir, repo, state: join(dir, 'state'), put, greet, done: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function launch(repo: string, state: string): Promise<{ url: string; child: ChildProcess; stop: () => Promise<void> }> {
  const child = spawn('bun', [join(import.meta.dir, '../serve.ts'), '--repo', repo, '--state', state], { stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise<string>((ok, no) => {
    child.stdout!.once('data', (d) => ok(String(d).trim()));
    child.once('exit', () => no(new Error('the launcher left')));
  });
  return { url, child, stop: () => new Promise((ok) => { if (child.exitCode !== null) ok(); else { child.once('exit', () => ok()); child.kill('SIGTERM'); } }) };
}

export const chrome = () => chromium.launch({ executablePath: process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome' });
