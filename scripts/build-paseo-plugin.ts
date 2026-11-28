// Builds the Paseo plugin as one npm package, @disintegrator/raven-paseo, that installs with
// `paseo plugin install npm:@disintegrator/raven-paseo`.
//
// Paseo compiles a plugin from its entry files, index.client.ts and index.server.ts, and installs an
// npm plugin with `npm install --omit=dev --ignore-scripts`. raven's engine, protocol and UI are
// private workspace packages, so they cannot be dependencies: they are bundled in here, with every
// third-party package they use. What Paseo supplies to every plugin (its SDK, React, React Native,
// TanStack Query and zod) stays external, as it is in Paseo's own build. Each bundle has a source
// map beside it, with the sources in it.
//
// The review app is built ahead of time (scripts/build-paseo-app.ts), since Paseo cannot build it,
// and carried inside the client's bundle where client/web.ts requires ./review-app.js.
//
//   bun scripts/build-paseo-plugin.ts [--version v1.2.3] [--out dist/paseo-plugin]
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { BunPlugin } from 'bun';
import { buildPanelApp } from './build-paseo-app.ts';
import { noticesFile, noticesFor } from './notices.ts';

export const PACKAGE_NAME = '@disintegrator/raven-paseo';

/** Supplied by Paseo to every plugin; the same list Paseo's compiler leaves external. */
const SDK = [
  '@getpaseo/plugin',
  '@getpaseo/plugin/client',
  '@getpaseo/plugin/client/ui',
  '@getpaseo/plugin/client/react-native',
  '@getpaseo/plugin/server',
  '@getpaseo/plugin/server/provider',
  '@getpaseo/plugin/server/usage',
  '@getpaseo/plugin/server/acp',
];
const CLIENT_HOST = [...SDK, '@tanstack/react-query', 'react', 'react/jsx-runtime', 'react-native', 'zod'];
const SERVER_HOST = [...SDK, 'zod', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)];

const { values } = parseArgs({
  options: {
    version: { type: 'string', default: 'v0.0.0-dev' },
    out: { type: 'string', default: 'dist/paseo-plugin' },
  },
});
const version = values.version!.replace(/^v/, '');
const root = new URL('..', import.meta.url).pathname;
const plugin = join(root, 'packages/paseo-plugin');
const out = resolve(root, values.out!);
// The folder is emptied first: never the repository, or a folder it is in.
if (!relative(out, root).startsWith('..')) throw new Error(`--out ${values.out} would hold the repository, and the build empties it first`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const inputs = new Set<string>();
const panelApp = await buildPanelApp();
for (const file of panelApp.files) inputs.add(file);
// Built beside the package, not into the checkout: client/review-app.js there is the developer's.
const scratch = mkdtempSync(join(tmpdir(), 'raven-panel-app-'));
const builtApp = join(scratch, 'review-app.js');
writeFileSync(builtApp, panelApp.text);
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
console.log(`built the panel's review app (${Math.round(Buffer.byteLength(panelApp.text) / 1000)} KB)`);
const builds = [
  { side: 'client', entry: 'index.client.tsx', target: 'browser', external: CLIENT_HOST },
  { side: 'server', entry: 'index.server.ts', target: 'node', external: SERVER_HOST },
] as const;
for (const { side, entry, target, external } of builds) {
  const built = await Bun.build({
    entrypoints: [join(plugin, entry)],
    outdir: join(out, side),
    naming: 'index.js',
    target,
    format: 'esm',
    external: [...external],
    sourcemap: 'linked',
    metafile: true,
    // The production JSX runtime: Paseo supplies react/jsx-runtime, not the development one.
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: side === 'client' ? [withApp(builtApp)] : [],
  });
  if (!built.success) throw new AggregateError(built.logs, `could not build the plugin's ${side}`);
  if (side === 'client') checkClient(await built.outputs.find((o) => o.kind === 'entry-point')!.text());
  const meta = typeof built.metafile === 'string' ? JSON.parse(built.metafile) : built.metafile;
  // Bun gives the paths relative to the working directory.
  for (const input of Object.keys(meta?.inputs ?? {})) inputs.add(resolve(input));
  // Paseo looks for its entries by name, as TypeScript, at the package's top.
  writeFileSync(join(out, `index.${side}.ts`), `export { default } from './${side}/index.js';\n`);
  console.log(`built ${side}/index.js`);
}

copyFileSync(join(plugin, 'paseo-plugin.json'), join(out, 'paseo-plugin.json'));
copyFileSync(join(plugin, 'OVERVIEW.md'), join(out, 'OVERVIEW.md'));
copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
const notices = noticesFor(root, [...inputs]);
writeFileSync(join(out, 'THIRD-PARTY-NOTICES.md'), noticesFile(notices));

const source = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8')) as { description: string; license: string };
const manifest = {
  name: PACKAGE_NAME,
  version,
  description: source.description,
  license: source.license,
  type: 'module',
  keywords: ['paseo', 'paseo-plugin', 'code-review'],
  homepage: 'https://github.com/disintegrator/raven#paseo-plugin',
  bugs: 'https://github.com/disintegrator/raven/issues',
  // npm's trusted publishing checks this against the repository the workflow runs in.
  repository: { type: 'git', url: 'git+https://github.com/disintegrator/raven.git', directory: 'packages/paseo-plugin' },
  files: [
    'paseo-plugin.json',
    'OVERVIEW.md',
    'THIRD-PARTY-NOTICES.md',
    'index.client.ts',
    'index.server.ts',
    'client/',
    'server/',
  ],
  publishConfig: { access: 'public' },
};
writeFileSync(join(out, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${PACKAGE_NAME}@${version} to ${values.out} (${notices.length} third-party packages)`);

/** Finds the app where it was built, for client/web.ts's require of ./review-app.js. */
function withApp(built: string): BunPlugin {
  return {
    name: 'raven-panel-app',
    setup(build) {
      build.onResolve({ filter: /^\.\/review-app\.js$/ }, () => ({ path: built }));
    },
  };
}

/** The client's bundle has the app in it, and imports nothing but what Paseo supplies. */
function checkClient(text: string) {
  if (!text.includes('raven-app-style')) throw new Error("the client's bundle does not carry the review app");
  const imports = new Bun.Transpiler({ loader: 'js' }).scan(text).imports.map((i) => i.path).filter((p) => !CLIENT_HOST.includes(p));
  if (imports.length) throw new Error(`the client's bundle imports ${imports.join(', ')}, which Paseo does not supply`);
}
