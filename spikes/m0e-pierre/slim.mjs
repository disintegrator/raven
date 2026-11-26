// Experiment: can we own the bundle so @pierre/diffs carries only the grammars a review needs?
// Build our own client bundle with esbuild (aliases below), then run it through Paseo's compiler.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const S = '/tmp/claude-1000/pierre-spike';
const require = createRequire(`${S}/package.json`);
const { build } = require('/home/devbox/github.com/disintegrator/paseo-review/node_modules/esbuild');

const LANGS = ['go', 'typescript', 'tsx', 'javascript', 'jsx', 'sql', 'yaml', 'json', 'markdown', 'shellscript', 'toml', 'proto', 'css', 'html', 'docker', 'makefile'];
mkdirSync(`${S}/slim`, { recursive: true });
writeFileSync(`${S}/slim/langs.mjs`, `export const bundledLanguages = {\n${LANGS.map((l) => `  ${JSON.stringify(l)}: () => import('@shikijs/langs/${l}'),`).join('\n')}\n};\n`);
writeFileSync(`${S}/slim/stub.mjs`, `export default undefined;\nexport function createOnigurumaEngine() { throw new Error('WebAssembly engine left out of this bundle'); }\nexport function loadZedTheme() { throw new Error('Highlights backend left out of this bundle'); }\n`);
writeFileSync(`${S}/slim/shiki-themes.mjs`, "import { createThemeCollection } from '/tmp/claude-1000/pierre-spike/node_modules/@pierre/theming/dist/modules/createThemeCollection.js';\nimport { createTheme } from '/tmp/claude-1000/pierre-spike/node_modules/@pierre/theming/dist/modules/createTheme.js';\nconst LOADERS = { 'github-light': () => import('@shikijs/themes/github-light'), 'github-dark': () => import('@shikijs/themes/github-dark') };\nexport const shikiThemes = createThemeCollection({ themes: Object.entries(LOADERS).map(([name, load]) => createTheme({ name, collection: 'shiki', colorScheme: name.endsWith('light') ? 'light' : 'dark', load })) });\n");
writeFileSync(`${S}/slim/entry.mjs`, `import { FileDiff } from '@pierre/diffs';\nimport { FileTree } from '@pierre/trees';\nexport { FileDiff, FileTree };\n`);

const alias = {
  name: 'slim-shiki',
  setup(b) {
    b.onResolve({ filter: /^shiki\/langs$/ }, () => ({ path: `${S}/slim/langs.mjs` }));
    b.onResolve({ filter: /^shiki\/(wasm|engine\/oniguruma)$/ }, () => ({ path: `${S}/slim/stub.mjs` }));
    b.onResolve({ filter: /^@pierre\/highlights\/themes\/loader$/ }, () => ({ path: `${S}/slim/stub.mjs` }));
    b.onResolve({ filter: /collections\/shiki\.js$/ }, () => ({ path: `${S}/slim/shiki-themes.mjs` }));
    b.onResolve({ filter: /backends\/highlights\.js$/ }, () => ({ path: `${S}/slim/stub.mjs` }));
  },
};

const kb = (n, gz) => `${(n / 1024).toFixed(0)} KB (${(gz / 1024).toFixed(0)} KB gzipped)`;
const out = await build({
  entryPoints: [`${S}/slim/entry.mjs`], bundle: true, format: 'cjs', platform: 'browser', target: 'es2020',
  minify: true, write: false, metafile: true, plugins: [alias], logLevel: 'error', absWorkingDir: S,
});
const code = out.outputFiles[0].text;
console.log('our bundle (diffs + trees, 16 grammars):', kb(Buffer.byteLength(code), gzipSync(code).length));
const inputs = Object.entries(out.metafile.outputs[Object.keys(out.metafile.outputs)[0]].inputs)
  .map(([file, v]) => [file.replace(/^.*node_modules\//, ''), v.bytesInOutput])
  .reduce((acc, [file, bytes]) => {
    const pkg = file.startsWith('@') ? file.split('/').slice(0, 2).join('/') : file.split('/')[0];
    const key = pkg.startsWith('@shikijs/langs') ? `@shikijs/langs/${file.split('/')[2]}` : pkg;
    acc[key] = (acc[key] ?? 0) + bytes;
    return acc;
  }, {});
console.log('largest parts:', Object.entries(inputs).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k} ${(v / 1024).toFixed(0)}K`).join(', '));

// Feed the prebuilt bundle to Paseo's compiler as a plain module, as the plugin would.
writeFileSync(`${S}/client/pierre.cjs`, code);
writeFileSync(`${S}/client/web.ts`, `declare const require: (id: string) => any;\nexport function mount(node: any) {\n  const { FileDiff, FileTree } = require('./pierre.cjs');\n  new FileDiff({ overflow: 'wrap' }).render({ oldFile: { name: 'a.go', contents: 'package a\\n' }, newFile: { name: 'a.go', contents: 'package a\\n\\nfunc A() {}\\n' }, containerWrapper: node });\n  new FileTree({ paths: ['a.go'] }).render({ containerWrapper: node });\n}\n`);
const dir = readdirSync('/home/devbox/.local/share/mise/installs/npm-getpaseo-cli/0.17.3/node_modules/.mise').find((d) => d.startsWith('@getpaseo+server@0.17.3'));
const { compileDirectoryPlugin } = await import(`/home/devbox/.local/share/mise/installs/npm-getpaseo-cli/0.17.3/node_modules/.mise/${dir}/node_modules/@getpaseo/server/dist/server/server/plugins/compiler-build.js`);
const compiled = (await compileDirectoryPlugin(S, '0.17.3')).clientBundle;
console.log("through Paseo's compiler:", kb(Buffer.byteLength(compiled), gzipSync(compiled).length));
