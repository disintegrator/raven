// Builds raven's release binaries: one self-contained program per platform, made by Bun from the
// command line's source, with the browser scripts built into it. Nothing needs installing to run one.
// Beside them go raven's LICENSE and THIRD-PARTY-NOTICES.md, the licenses of what is built in.
//
// The browser scripts are built with Vite (packages/ui/build.ts), here and nowhere in the binary:
// what builds the app is no part of a release.
//
//   bun scripts/reference-build.ts [--version v1.2.3] [--target linux-x64 ...] [--out dist]
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { BunPlugin } from 'bun';
import { buildBrowser } from '../packages/cli/src/bundle.ts';
import { commandFiles, noticesFile, noticesFor } from './notices.ts';

/** Release asset name → Bun's target. */
const TARGETS = {
  'linux-x64': 'bun-linux-x64',
  'linux-arm64': 'bun-linux-arm64',
  'darwin-arm64': 'bun-darwin-arm64',
} as const satisfies Record<string, Bun.Build.CompileTarget>;
type Target = keyof typeof TARGETS;

const { values } = parseArgs({
  options: {
    version: { type: 'string', default: 'dev' },
    target: { type: 'string', multiple: true },
    out: { type: 'string', default: 'dist' },
  },
});
const root = new URL('..', import.meta.url).pathname;
// Relative to the repository, or absolute.
const out = resolve(root, values.out!);
// The folder is emptied first: never the repository, or a folder it is in.
if (!relative(out, root).startsWith('..')) throw new Error(`--out ${values.out} would hold the repository, and the build empties it first`);
const targets = (values.target ?? Object.keys(TARGETS)) as Target[];
for (const t of targets) if (!(t in TARGETS)) throw new Error(`unknown target ${t}; known: ${Object.keys(TARGETS).join(', ')}`);

// The review app and the shared-file viewer, built once and put in place of web/embedded.ts.
// Built here every time, never taken from the cache a checkout keeps (bundle.ts).
const [main, viewer] = await Promise.all([buildBrowser('main'), buildBrowser('viewer')]);
console.log(`built the browser scripts: page ${kb(main.text)}, shared file ${kb(viewer.text)}`);
const embed: BunPlugin = {
  name: 'raven-embed-browser-scripts',
  setup(build) {
    build.onLoad({ filter: /[\\/]cli[\\/]src[\\/]web[\\/]embedded\.ts$/ }, () => ({
      contents: `export default ${JSON.stringify({ main: main.text, viewer: viewer.text })};`,
      loader: 'ts',
    }));
  },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const sums: string[] = [];
for (const name of targets) {
  const outfile = join(out, `raven-${name}`);
  const result = await Bun.build({
    entrypoints: [join(root, 'packages/cli/src/bin.ts')],
    compile: { target: TARGETS[name], outfile },
    define: { RAVEN_VERSION: JSON.stringify(values.version) },
    minify: true,
    plugins: [embed],
  });
  if (!result.success) throw new AggregateError(result.logs, `could not build ${name}`);
  sums.push(`${createHash('sha256').update(readFileSync(outfile)).digest('hex')}  ${basename(outfile)}`);
  console.log(`built ${basename(outfile)}`);
}
writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);

copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
const notices = noticesFor(root, [...(await commandFiles(root)), ...main.files, ...viewer.files]);
writeFileSync(join(out, 'THIRD-PARTY-NOTICES.md'), noticesFile(notices));
console.log(`wrote LICENSE and THIRD-PARTY-NOTICES.md (${notices.length} packages)`);

function kb(text: string): string {
  return `${Math.round(Buffer.byteLength(text) / 1000)} KB`;
}
