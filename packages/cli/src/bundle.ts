// The scripts that run in a browser: the review app (web/main.ts) and the app inside a shared file
// (web/viewer.ts). A release binary carries them built; from source they are built with Bun's bundler.
import { fileURLToPath } from 'node:url';
import embedded from './web/embedded.ts';

export type BrowserEntry = 'main' | 'viewer';

/** Builds one browser script: one file, no imports left, minified. */
export async function buildBrowserScript(entry: BrowserEntry): Promise<string> {
  const out = await Bun.build({
    entrypoints: [fileURLToPath(new URL(`./web/${entry}.ts`, import.meta.url))],
    target: 'browser', format: 'iife', minify: true,
  });
  if (!out.success || !out.outputs[0]) throw new AggregateError(out.logs, `could not build web/${entry}.ts`);
  return out.outputs[0].text();
}

/** A browser script: the one built into the binary, else built now. */
export function browserScript(entry: BrowserEntry): Promise<string> {
  const ready = embedded[entry];
  return ready ? Promise.resolve(ready) : buildBrowserScript(entry);
}
