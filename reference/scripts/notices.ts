// The license texts a release carries beside its binaries: raven's own, and one for every
// third-party package built into a binary. MIT and BSD licenses ask that their notice go with every
// copy, and a binary is a copy of each package bundled into it. A package's NOTICE file, which the
// Apache license asks to be passed on, goes with its license.
//
// The packages are the ones the bundlers report having bundled (Bun's metafile for the command line,
// the module ids of Vite's build for the browser scripts), so a new dependency is covered
// as soon as it is used, and one that is installed but not bundled is not listed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { buildBrowser } from '../packages/cli/src/bundle.ts';

/** The files of the command line itself, as a binary has it: the browser scripts are not among them. */
export async function commandFiles(root: string): Promise<string[]> {
  const entry = 'packages/cli/src/bin.ts';
  const built = await Bun.build({ entrypoints: [join(root, entry)], target: 'bun', minify: true, metafile: true });
  if (!built.success) throw new AggregateError(built.logs, `could not build ${entry}`);
  const meta = typeof built.metafile === 'string' ? JSON.parse(built.metafile) : built.metafile;
  // Bun gives the paths relative to the working directory.
  return Object.keys(meta?.inputs ?? {}).map((f) => resolve(f));
}

/** Everything that goes into a binary: the command line, and its two browser scripts. */
export async function bundledFiles(root: string): Promise<string[]> {
  const [command, main, viewer] = await Promise.all([commandFiles(root), buildBrowser('main'), buildBrowser('viewer')]);
  return [...new Set([...command, ...main.files, ...viewer.files])];
}

export interface Notice {
  name: string; version: string; license: string; text: string; notice?: string;
  /** For a text kept here by hand, where it comes from. */
  source?: string;
}

/**
 * The license texts of packages that ship none, kept by hand in scripts/licenses: a package built in
 * with no license file of its own, and none here, stops the build. Each file starts with lines
 * marked `#` that say where its text comes from.
 */
const BY_HAND: Record<string, string> = {
  '@stylexjs/stylex': 'stylexjs-stylex.txt',
  '@tanstack/markdown': 'tanstack-markdown.txt',
};

function byHand(name: string): { text: string; source: string } | null {
  const file = BY_HAND[name];
  if (!file) return null;
  const lines = readFileSync(new URL(`./licenses/${file}`, import.meta.url), 'utf8').trim().split('\n');
  const head = lines.findIndex((line) => !line.startsWith('#'));
  return {
    source: lines.slice(0, head).map((line) => line.replace(/^#\s?/, '')).join(' '),
    text: lines.slice(head).join('\n').trim(),
  };
}

/** One notice per third-party package that the given files come from (paths absolute, or relative to root), sorted by name. */
export function noticesFor(root: string, files: string[]): Notice[] {
  const dirs = new Set<string>();
  for (const given of files) {
    const file = isAbsolute(given) ? given : join(root, given);
    const at = file.lastIndexOf('node_modules/');
    if (at < 0) continue; // raven's own source
    const rest = file.slice(at + 'node_modules/'.length).split('/');
    const name = rest[0]!.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]!;
    dirs.add(join(file.slice(0, at), 'node_modules', name));
  }
  const notices: Notice[] = [];
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
    if (pkg.name.startsWith('@raven/')) continue;
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
    const kept = file && existsSync(join(dir, file)) ? null : byHand(pkg.name);
    if (!file && !kept) {
      throw new Error(`${pkg.name}@${pkg.version} is built into raven but has no license file in ${relative(root, dir) || dirname(dir)}; its license text has to be added to scripts/licenses, and named in scripts/notices.ts, before a release`);
    }
    const noticeFile = readdirSync(dir).find((f) => /^notice(\.(md|txt))?$/i.test(f));
    notices.push({
      name: pkg.name, version: pkg.version, license: pkg.license ?? 'see the text',
      text: kept ? kept.text : readFileSync(join(dir, file!), 'utf8').trim(),
      ...(kept ? { source: kept.source } : {}),
      ...(noticeFile ? { notice: readFileSync(join(dir, noticeFile), 'utf8').trim() } : {}),
    });
  }
  return notices.sort((a, b) => a.name.localeCompare(b.name));
}

/** The file of third-party notices, as Markdown. */
export function noticesFile(notices: Notice[]): string {
  const head = [
    '# Third-party notices',
    '',
    'The raven binaries include the following packages. Each is used under the license below, whose',
    'text is reproduced as the package ships it (or, where it ships none, as said beside it).',
    '',
    ...notices.map((n) => `- ${n.name} ${n.version} (${n.license})`),
  ];
  const body = notices.map((n) => [
    `## ${n.name} ${n.version}`, '', `License: ${n.license}`, '', ...(n.source ? [n.source, ''] : []), '```text', n.text, '```',
    ...(n.notice ? ['', 'NOTICE:', '', '```text', n.notice, '```'] : []),
  ].join('\n'));
  return `${[head.join('\n'), ...body].join('\n\n')}\n`;
}
