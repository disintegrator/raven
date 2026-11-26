// Throwaway git repositories for tests. Git runs with no system config and an empty global config, so
// the developer's own settings (core.attributesFile, diff options) cannot leak into results.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'paseo-review-home-'));
export const globalConfig = join(home, 'gitconfig');
writeFileSync(globalConfig, '');
process.env.GIT_CONFIG_GLOBAL = globalConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.XDG_CONFIG_HOME = join(home, 'xdg');
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 'Test';
process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 'test@example.com';

export interface Fixture {
  dir: string;
  git(...args: string[]): string;
  write(files: Record<string, string | null>): void;
  commit(message: string, files?: Record<string, string | null>): string;
  cleanup(): void;
}

export function fixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'paseo-review-repo-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '--quiet', '--initial-branch=main');
  const write = (files: Record<string, string | null>) => {
    for (const [path, content] of Object.entries(files)) {
      const abs = join(dir, path);
      if (content === null) rmSync(abs, { force: true });
      else {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    }
  };
  return {
    dir,
    git,
    write,
    commit(message, files) {
      if (files) write(files);
      git('add', '--all');
      git('commit', '--quiet', '--allow-empty', '-m', message);
      return git('rev-parse', 'HEAD');
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** Sets a global attributes file through the test's global git config. */
export function setGlobalAttributes(text: string | undefined) {
  const file = join(home, 'global-attributes');
  writeFileSync(globalConfig, text === undefined ? '' : `[core]\n\tattributesFile = ${file}\n`);
  if (text !== undefined) writeFileSync(file, text);
}
