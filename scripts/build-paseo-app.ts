// Builds the review app for Paseo's panel ahead of time, into
// packages/paseo-plugin/client/review-app.js, where a directory install of the plugin finds it.
// Paseo compiles a plugin from source with esbuild, and the app can only be built with Vite and its
// plugins (packages/ui/build.ts), so the panel can only have the app as a script built before.
//
// The file is not committed: it is 880 KB of minified text, and would be out of date with each
// change to the app. Run this before `paseo plugin reload` of a directory install, the first time and
// whenever the app has changed. The npm package builds it itself (scripts/build-paseo-plugin.ts).
//
//   bun scripts/build-paseo-app.ts [--out packages/paseo-plugin/client/review-app.js]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp } from '../packages/ui/build.ts';

const root = new URL('..', import.meta.url).pathname;

/** The entry that exports the panel's mountReview. */
export const PANEL_APP_ENTRY = resolve(root, 'packages/paseo-plugin/app/panel.ts');

/** Where a directory install finds the built app: client/web.ts requires it from there. */
export const PANEL_APP_FILE = resolve(root, 'packages/paseo-plugin/client/review-app.js');

export interface PanelApp {
  /** The module, ready to be written. */
  text: string;
  /** The files it was built from, for the notices of the package that carries it. */
  files: string[];
}

/** Builds the panel's app: one ES module that exports mountReview, and imports nothing. */
export async function buildPanelApp(): Promise<PanelApp> {
  // ES2020, what Paseo's compiler turns a client bundle into. Built so here, it is left only async
  // functions to rewrite: the file is 10 KB larger than at ES2023, and the panel's bundle 10 KB smaller.
  const built = await buildApp({ entry: PANEL_APP_ENTRY, format: 'es', target: 'es2020' });
  const problem = whatItImports(built.text);
  if (problem) throw new Error(`the panel's app ${problem}: it has to carry everything it runs, and share no React with Paseo`);
  const files = built.modules.filter((m) => !m.id.startsWith('\0')).map((m) => m.id.replace(/\?.*$/, ''));
  const head = '// The review app for Paseo\'s panel, built by scripts/build-paseo-app.ts from app/panel.ts. Do not edit.\n';
  return { text: head + built.text, files: [...new Set(files)] };
}

/** Says what a module imports, when it imports anything; and when it does not export mountReview. */
export function whatItImports(text: string): string | null {
  const { imports, exports } = new Bun.Transpiler({ loader: 'js' }).scan(text);
  if (imports.length) return `imports ${imports.map((i) => `${i.path} (${i.kind})`).join(', ')}`;
  if (!exports.includes('mountReview')) return `exports ${exports.join(', ') || 'nothing'}, not mountReview`;
  return null;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: 'string', default: PANEL_APP_FILE } } });
  const out = resolve(root, values.out!);
  const app = await buildPanelApp();
  writeFileSync(out, app.text);
  console.log(`wrote ${out} (${Math.round(Buffer.byteLength(app.text) / 1000)} KB)`);
}
