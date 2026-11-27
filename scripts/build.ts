// Builds raven's release binaries: one self-contained program per platform, made by Bun from the
// command line's source, with the browser scripts built into it. Nothing needs installing to run one.
// Beside them go raven's LICENSE and THIRD-PARTY-NOTICES.md, the licenses of what is built in.
//
//   bun scripts/build.ts [--version v1.2.3] [--target linux-x64 ...] [--out dist]
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import type { BunPlugin } from 'bun';
import { buildBrowserScript } from '../packages/cli/src/bundle.ts';
import { bundledFiles, noticesFile, noticesFor } from './notices.ts';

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
const out = join(root, values.out!);
const targets = (values.target ?? Object.keys(TARGETS)) as Target[];
for (const t of targets) if (!(t in TARGETS)) throw new Error(`unknown target ${t}; known: ${Object.keys(TARGETS).join(', ')}`);

// The review app and the shared-file viewer, built once and put in place of web/embedded.ts.
const [main, viewer] = await Promise.all([buildBrowserScript('main'), buildBrowserScript('viewer')]);
const embed: BunPlugin = {
  name: 'raven-embed-browser-scripts',
  setup(build) {
    build.onLoad({ filter: /[\\/]cli[\\/]src[\\/]web[\\/]embedded\.ts$/ }, () => ({
      contents: `export default ${JSON.stringify({ main, viewer })};`,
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
const notices = noticesFor(root, await bundledFiles(root));
writeFileSync(join(out, 'THIRD-PARTY-NOTICES.md'), noticesFile(notices));
console.log(`wrote LICENSE and THIRD-PARTY-NOTICES.md (${notices.length} packages)`);
