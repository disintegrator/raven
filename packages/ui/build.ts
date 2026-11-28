// Builds a script that runs the review app in a browser, from a host's entry file: one file, with
// nothing left to load and the app's stylesheet inside it. Vite does the work, because what the app
// is built from are Vite plugins: the router's (it writes the route tree), StyleX's (it turns the
// styles written beside each part into a stylesheet) and Redact's (it stands in for React).
//
// This file is for building only (and dev.ts for working on the app). Nothing that runs in a release imports it.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UserOptions as StylexOptions } from '@stylexjs/unplugin';
import stylexPlugin from '@stylexjs/unplugin/vite';
import { redact } from '@tanstack/redact/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { build, type InlineConfig, type Plugin, type PluginOption } from 'vite';

// The package's types are written for CommonJS, where a default export arrives wrapped. A module is given the plugin itself.
const stylex = stylexPlugin as unknown as (options: Partial<StylexOptions>) => PluginOption;

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const APP = fileURLToPath(new URL('./src/app/', import.meta.url));

/** Where the app's stylesheet goes in the script: src/app/styles/sheet.ts holds this text until a build replaces it. */
export const STYLESHEET_SLOT = '__RAVEN_STYLESHEET__';

/** What renders the app. React itself is the way back, should Redact let us down. */
export type Runtime = 'redact' | 'react';

export interface ScriptOptions {
  /** The host's entry file. */
  entry: string;
  /** A script for a `<script>` element (iife), or a module that exports what its entry does (es). */
  format?: 'iife' | 'es';
  runtime?: Runtime;
  minify?: boolean;
  /** The JavaScript it is written in: es2023, browsers of the last two years or so, unless the host takes less. */
  target?: string;
}

/**
 * What of React Redact leaves out of the script: the parts nothing in it uses. Each was checked
 * against every module of the built script (the app and every package it is built from):
 *
 * - hydration: nothing calls `hydrateRoot`; every host mounts with `createRoot` (mount.tsx).
 * - activity: nothing renders `<Activity>`.
 * - fragmentRefs: no `ref` is put on a Fragment, and nothing calls what only a fragment's ref has
 *   (`observeUsing`).
 * - lazy: nothing calls `React.lazy`; the routes are built in, not split off (autoCodeSplitting).
 *
 * The rest stays: the router's error boundary is a class with getDerivedStateFromError, its links
 * use forwardRef, its matches Suspense and memo, ui-sdk's popups createPortal, and every library
 * context. A part left out is not an error when it is used after all: it is a stub that quietly
 * does less (a Fragment's ref stays null, an Activity shows its children), so whoever brings in
 * one of these turns it on again here.
 */
export const REDACT_FEATURES = { hydration: false, activity: false, fragmentRefs: false, lazy: false } as const;

/** The plugins the app is built with, in the order they have to run. */
export function appPlugins(runtime: Runtime, { minify = true, dev = false }: { minify?: boolean; dev?: boolean } = {}): PluginOption[] {
  return [
    tanstackRouter({
      target: 'react',
      routesDirectory: `${APP}routes`,
      generatedRouteTree: `${APP}routeTree.gen.ts`,
      // One file is the point: a shared review loads nothing.
      autoCodeSplitting: false,
      quoteStyle: 'single',
      semicolons: true,
      disableLogging: true,
    }),
    stylex({
      // In development (dev.ts) StyleX serves the stylesheet itself, and the page keeps it up to date.
      dev,
      runtimeInjection: false,
      // Not in cascade layers: a page that hosts the app (Paseo) has styles outside any layer, and those would win.
      useCSSLayers: false,
      // The app's own, so that another StyleX app on the same page shares no class with it.
      classNamePrefix: 'rv',
      unstable_moduleResolution: { type: 'commonJS', rootDir: ROOT },
      // Vite's minifier never sees the stylesheet StyleX writes, so StyleX's own CSS compiler minifies it.
      lightningcssOptions: { minify },
    }),
    react(),
    ...(runtime === 'redact' ? [redact({ features: REDACT_FEATURES })] : []),
  ];
}

/** A script as built, and what went into it. */
export interface BuiltScript {
  /** The script, with its stylesheet in it. */
  text: string;
  /**
   * Every module the script holds, by its id: a file's path, or a virtual module's name. The
   * notices of a release are made from the files among them that are in node_modules.
   */
  modules: BuiltModule[];
}

export interface BuiltModule {
  id: string;
  /** What the module takes in the script before it is minified. */
  bytes: number;
}

/** The whole of Vite's configuration for a script: here, so that a measurement builds what a release does. */
export function viteConfig({ entry, format = 'iife', runtime = runtimeFromEnvironment(), minify = true, target = 'es2023' }: ScriptOptions, outDir: string): InlineConfig {
  return {
    root: ROOT,
    configFile: false,
    mode: 'production',
    logLevel: 'warn',
    plugins: appPlugins(runtime, { minify }),
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir,
      emptyOutDir: false,
      minify,
      cssCodeSplit: false,
      target,
      lib: { entry, formats: [format], name: 'raven', fileName: () => 'script.js' },
      rolldownOptions: {
        output: {
          // One file whatever the format: what a library imports lazily (ui-sdk's sheets) is put in it too.
          codeSplitting: false,
          // Vite keeps a library's ES module readable, for whoever bundles it next to shake. This one
          // is a whole app, shaken already, so it is minified as the script is.
          ...(minify && format === 'es' ? { minify: true, comments: false } : {}),
        },
      },
    },
  };
}

/** Builds one script and gives its text. */
export async function buildScript(options: ScriptOptions): Promise<string> {
  return (await buildApp(options)).text;
}

/** The build under way, if any. Builds run one at a time: each sets NODE_ENV for its length, and the router's plugin writes the route tree. */
let previous: Promise<unknown> = Promise.resolve();

/** Builds one script, and says what went into it. */
export function buildApp(options: ScriptOptions): Promise<BuiltScript> {
  const next = previous.then(() => buildAppNow(options));
  previous = next.catch(() => {});
  return next;
}

async function buildAppNow(options: ScriptOptions): Promise<BuiltScript> {
  // Built into a folder of its own and read back: StyleX writes its stylesheet as a file beside the script.
  const out = mkdtempSync(join(tmpdir(), 'raven-app-'));
  // Vite builds for whatever NODE_ENV names when something has set it, and a test runner sets it to
  // "test": the script would then be built for development, and ask React for what it only has there.
  const environment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const modules: BuiltModule[] = [];
  const listModules: Plugin = {
    name: 'raven-list-modules',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, module] of Object.entries(chunk.modules)) modules.push({ id, bytes: module.renderedLength });
      }
    },
  };
  try {
    const config = viteConfig(options, out);
    await build({ ...config, plugins: [...(config.plugins ?? []), listModules] });
    const files = readdirSync(out, { recursive: true, encoding: 'utf8' });
    const sheets = files.filter((f) => f.endsWith('.css')).sort().map((f) => readFileSync(join(out, f), 'utf8'));
    if (!sheets.length) throw new Error(`building ${options.entry} gave no stylesheet: StyleX found no styles in it`);
    return { text: withStylesheet(readFileSync(join(out, 'script.js'), 'utf8'), [baseStyles(), ...sheets].join('\n')), modules };
  } finally {
    if (environment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = environment;
    rmSync(out, { recursive: true, force: true });
  }
}

/** The few rules no part owns (src/app/styles/base.css), without their comments. */
function baseStyles(): string {
  return readFileSync(`${APP}styles/base.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n/g, '\n').trim();
}

/** Puts the stylesheet where the script keeps its slot for it. */
export function withStylesheet(script: string, css: string): string {
  const slot = new RegExp(`(["'\`])${STYLESHEET_SLOT}\\1`);
  if (!slot.test(script)) throw new Error('the script has no place for its stylesheet: nothing in it mounts the review app');
  // A function, so that nothing in the stylesheet is read as a pattern of the replacement.
  return script.replace(slot, () => JSON.stringify(css));
}

function runtimeFromEnvironment(): Runtime {
  return process.env.RAVEN_RUNTIME === 'react' ? 'react' : 'redact';
}
