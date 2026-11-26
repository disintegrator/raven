// Compiles the scratch plugin with Paseo 0.17.3's own compiler, once per variant, and reports the client
// bundle size and which Shiki grammars ended up inside it.
import { writeFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const compilerDir = readdirSync('/home/devbox/.local/share/mise/installs/npm-getpaseo-cli/0.17.3/node_modules/.mise').find((d) => d.startsWith('@getpaseo+server@0.17.3'));
const { compileDirectoryPlugin } = await import(
  `/home/devbox/.local/share/mise/installs/npm-getpaseo-cli/0.17.3/node_modules/.mise/${compilerDir}/node_modules/@getpaseo/server/dist/server/server/plugins/compiler-build.js`
);
const S = '/tmp/claude-1000/pierre-spike';

const variants = {
  diffs: `const { FileDiff } = require('@pierre/diffs');\n    new FileDiff({ theme: { dark: 'pierre-dark', light: 'pierre-light' }, overflow: 'wrap' }).render({ oldFile: { name: 'a.go', contents: 'package a\\n' }, newFile: { name: 'a.go', contents: 'package a\\n\\nfunc A() {}\\n' }, containerWrapper: node });`,
  trees: `const { FileTree } = require('@pierre/trees');\n    new FileTree({ paths: ['a.go', 'b/c.go'], flattenEmptyDirectories: true }).render({ containerWrapper: node });`,
};
variants.both = `${variants.diffs}\n    ${variants.trees}`;

const kb = (s) => `${(Buffer.byteLength(s) / 1024).toFixed(0)} KB (${(gzipSync(s).length / 1024).toFixed(0)} KB gzipped)`;
for (const [name, body] of Object.entries(variants)) {
  const imports = [name !== 'trees' ? "import { FileDiff } from '@pierre/diffs';" : '', name !== 'diffs' ? "import { FileTree } from '@pierre/trees';" : ''].join('\n');
  writeFileSync(`${S}/client/web.ts`, `${imports}\nexport function mount(node: any) {\n    ${body.replace(/const \{ \w+ \} = require\('@pierre\/\w+'\);\n\s*/g, '')}\n}\n`);
  const t0 = performance.now();
  try {
    const out = await compileDirectoryPlugin(S, '0.17.3');
    const code = out.clientBundle;
    const grammars = [...new Set([...code.matchAll(/"scopeName":\s*"(source|text)\.([\w.-]+)"/g)].map((m) => m[2]))];
    const wasm = /WebAssembly\.(instantiate|compile)/.test(code);
    console.log(`${name.padEnd(6)} ${kb(code).padEnd(26)} ${Math.round(performance.now() - t0)} ms  grammars bundled: ${grammars.length}${grammars.length ? ` (${grammars.slice(0, 8).join(', ')}${grammars.length > 8 ? ', …' : ''})` : ''}  wasm: ${wasm}  parses: ${(() => { try { new Function(code); return true; } catch { return false; } })()}`);
  } catch (err) {
    console.log(`${name.padEnd(6)} COMPILE ERROR:`, String(err.message).slice(0, 1500));
  }
}
