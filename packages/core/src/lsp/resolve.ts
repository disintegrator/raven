// Finding what a server needs before it starts: the project folder a file belongs to, the program to
// run, and the project's environment. The program's name comes from the person's settings; this file
// decides only where on this machine that name is looked for.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readdir, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';

const inside = (root: string, path: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/** Folders from one up to the repository root, nearest first. A folder outside the repository gives the root alone. */
function ancestors(repoRoot: string, from: string): string[] {
  if (!inside(repoRoot, from)) return [repoRoot];
  const dirs: string[] = [];
  for (let dir = from; ; dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === repoRoot || dirname(dir) === dir) break;
  }
  return dirs;
}

const globRe = (pattern: string) => new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);

/**
 * The project folder of a file, for one server. For each marker in order, the nearest folder that has
 * it, from the file's folder up to the repository root, wins; with none found it is the repository
 * root. A marker may hold a star: "*.sln".
 */
export async function projectRoot(repoRoot: string, fileDir: string, markers: string[]): Promise<string> {
  const dirs = ancestors(repoRoot, fileDir);
  const names = await Promise.all(dirs.map((dir) => readdir(dir).then((n) => new Set(n), () => new Set<string>())));
  for (const marker of markers) {
    const re = marker.includes('*') ? globRe(marker) : undefined;
    for (let i = 0; i < dirs.length; i++) {
      if (re ? [...names[i]!].some((n) => re.test(n)) : names[i]!.has(marker)) return dirs[i]!;
    }
  }
  return repoRoot;
}

async function executable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The full path of a program on a PATH. Entries that are not full paths are passed over: a server
 * starts in the project folder, so "." on the PATH would let the repository supply the program.
 */
export async function which(program: string, pathVar: string | undefined, platform: NodeJS.Platform = process.platform, pathExt?: string): Promise<string | undefined> {
  const endings = platform === 'win32' ? ['', ...(pathExt ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  for (const dir of (pathVar ?? '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    for (const ending of endings) {
      const full = join(dir, program + ending);
      if (await executable(full)) return full;
    }
  }
  return undefined;
}

export interface FoundCommand {
  /** The program's full path. */
  bin: string;
  args: string[];
  /** The command as the settings give it. */
  command: string[];
  /** Where the program was found: on the PATH, among the project's own installed tools, or by its full path. */
  from: 'path' | 'project' | 'full path';
}

export interface CommandSearch {
  pathVar: string | undefined;
  /** The project's own tool folders (node_modules/.bin), nearest first. Empty unless the repository is trusted. */
  projectBins: string[];
}

/** Every candidate whose program is installed, in the order the settings list them. */
export async function findCommands(candidates: string[][], search: CommandSearch): Promise<FoundCommand[]> {
  const found: FoundCommand[] = [];
  for (const command of candidates) {
    const [program, ...args] = command;
    if (!program) continue;
    if (isAbsolute(program)) {
      if (await executable(program)) found.push({ bin: program, args, command, from: 'full path' });
      continue;
    }
    if (/[\\/]/.test(program)) continue; // settings refuse these; never resolve one against the project
    let bin: string | undefined;
    for (const dir of search.projectBins) {
      if (await executable(join(dir, program))) {
        bin = join(dir, program);
        break;
      }
    }
    if (bin) found.push({ bin, args, command, from: 'project' });
    else if ((bin = await which(program, search.pathVar))) found.push({ bin, args, command, from: 'path' });
  }
  return found;
}

/** node_modules/.bin folders from the project folder up to the repository root, nearest first. */
export function projectBins(repoRoot: string, projectFolder: string): string[] {
  return ancestors(repoRoot, projectFolder).map((dir) => join(dir, 'node_modules', '.bin'));
}

export interface ProjectEnvironment {
  env: Record<string, string | undefined>;
  /** The tool that supplied it, when one did: "mise". */
  via?: string;
  /** Why the project's own environment is not in use, when it was asked for and could not be read. */
  note?: string;
}

const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');

/**
 * The environment a project's tools expect: the tool versions and variables it pins. Read through
 * mise, which gives them only for configuration the person has trusted (`mise trust`); for anything
 * else it refuses, and the environment this process started with is used.
 */
export async function projectEnvironment(folder: string, mode: 'auto' | 'mise' | 'none', base: Record<string, string | undefined> = process.env): Promise<ProjectEnvironment> {
  if (mode === 'none') return { env: base };
  const mise = await which('mise', base.PATH);
  if (!mise) return mode === 'mise' ? { env: base, note: 'lsp.environment is "mise", but mise is not on the PATH' } : { env: base };
  return new Promise((resolve) => {
    execFile(mise, ['env', '--json'], { cwd: folder, env: base as NodeJS.ProcessEnv, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) {
        try {
          const vars = JSON.parse(stdout) as Record<string, unknown>;
          const env = { ...base };
          for (const [key, value] of Object.entries(vars)) if (typeof value === 'string') env[key] = value;
          return resolve({ env, via: 'mise' });
        } catch {
          // Not JSON: fall through to the note.
        }
      }
      const said = stripAnsi(String(stderr)).split('\n').map((l) => l.trim()).filter(Boolean);
      const why = said.find((l) => /error/i.test(l)) ?? said[0] ?? (err ? err.message.split('\n')[0] : 'it printed something unexpected');
      resolve({ env: base, note: `mise did not give this project's environment, so tools come from the PATH this process started with: ${why!.slice(0, 300)}` });
    });
  });
}

/** A path inside a repository, relative to its root with forward slashes; undefined when it is outside. */
export function repoRelative(repoRoot: string, absolute: string): string | undefined {
  if (!inside(repoRoot, absolute)) return undefined;
  return relative(repoRoot, absolute).split(sep).join('/');
}
