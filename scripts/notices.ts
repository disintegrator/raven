// The license texts a release carries beside its binaries: raven's own, and one for every
// third-party package built into a binary. MIT and BSD licenses ask that their notice go with every
// copy, and a binary is a copy of each package bundled into it. A package's NOTICE file, which the
// Apache license asks to be passed on, goes with its license.
//
// The packages are the ones Bun reports having bundled, so a new dependency is covered as soon as it
// is used, and one that is installed but not bundled is not listed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

/** Everything that goes into a binary: the command line, and the two browser scripts built into it. */
export async function bundledFiles(root: string): Promise<string[]> {
  const builds = [
    { entry: 'packages/cli/src/bin.ts', target: 'bun' as const },
    { entry: 'packages/cli/src/web/main.ts', target: 'browser' as const },
    { entry: 'packages/cli/src/web/viewer.ts', target: 'browser' as const },
  ];
  const files = new Set<string>();
  for (const { entry, target } of builds) {
    const built = await Bun.build({ entrypoints: [join(root, entry)], target, minify: true, metafile: true });
    if (!built.success) throw new AggregateError(built.logs, `could not build ${entry}`);
    const meta = typeof built.metafile === 'string' ? JSON.parse(built.metafile) : built.metafile;
    for (const input of Object.keys(meta?.inputs ?? {})) files.add(input);
  }
  return [...files];
}

export interface Notice { name: string; version: string; license: string; text: string; notice?: string }

/** One notice per third-party package that the given files come from, sorted by name. */
export function noticesFor(root: string, files: string[]): Notice[] {
  const dirs = new Set<string>();
  for (const file of files) {
    const at = file.lastIndexOf('node_modules/');
    if (at < 0) continue; // raven's own source
    const rest = file.slice(at + 'node_modules/'.length).split('/');
    const name = rest[0]!.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]!;
    dirs.add(join(root, file.slice(0, at), 'node_modules', name));
  }
  const notices: Notice[] = [];
  for (const dir of dirs) {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
    if (pkg.name.startsWith('@raven/')) continue;
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
    if (!file || !existsSync(join(dir, file))) {
      throw new Error(`${pkg.name}@${pkg.version} is built into raven but has no license file in ${relative(root, dir) || dirname(dir)}; its notice has to be added to scripts/notices.ts by hand before a release`);
    }
    const noticeFile = readdirSync(dir).find((f) => /^notice(\.(md|txt))?$/i.test(f));
    notices.push({
      name: pkg.name, version: pkg.version, license: pkg.license ?? 'see the text',
      text: readFileSync(join(dir, file), 'utf8').trim(),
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
    'text is reproduced as the package ships it.',
    '',
    ...notices.map((n) => `- ${n.name} ${n.version} (${n.license})`),
  ];
  const body = notices.map((n) => [
    `## ${n.name} ${n.version}`, '', `License: ${n.license}`, '', '```text', n.text, '```',
    ...(n.notice ? ['', 'NOTICE:', '', '```text', n.notice, '```'] : []),
  ].join('\n'));
  return `${[head.join('\n'), ...body].join('\n\n')}\n`;
}
