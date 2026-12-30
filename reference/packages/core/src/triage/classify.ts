import { posix } from 'node:path';
import type { FileClass } from '@raven/protocol';

/** Lockfiles: always generated, skipped unless a rule shows them. */
export const LOCKFILES = new Set([
  'go.sum', 'go.work.sum', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock',
  'bun.lock', 'bun.lockb', 'deno.lock', 'Cargo.lock', 'Gemfile.lock', 'composer.lock', 'poetry.lock',
  'uv.lock', 'Pipfile.lock', 'pdm.lock', 'mix.lock', 'flake.lock', 'Package.resolved', 'pubspec.lock',
  'packages.lock.json', 'gradle.lockfile',
]);

const MANIFESTS = new Set([
  'go.mod', 'go.work', 'package.json', 'Cargo.toml', 'pyproject.toml', 'Gemfile', 'composer.json',
  'mix.exs', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'Package.swift', 'pubspec.yaml',
]);

const LANGUAGES: Record<string, string> = {
  go: 'go', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript',
  cjs: 'javascript', jsx: 'jsx', py: 'python', pyi: 'python', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin',
  rb: 'ruby', rake: 'ruby', gemspec: 'ruby', php: 'php', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp',
  hh: 'cpp', hxx: 'cpp', cs: 'csharp', swift: 'swift', sql: 'sql', md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  yaml: 'yaml', yml: 'yaml', json: 'json', jsonc: 'json', toml: 'toml', sh: 'shell', bash: 'shell', zsh: 'shell',
  ksh: 'shell', proto: 'protobuf', css: 'css', scss: 'scss', sass: 'sass', less: 'less', html: 'html', htm: 'html',
  xml: 'xml', svg: 'xml', xsd: 'xml', xsl: 'xml', plist: 'xml', csproj: 'xml', scala: 'scala', sc: 'scala',
  dart: 'dart', mm: 'objectivec', lua: 'lua', pl: 'perl', pm: 'perl', r: 'r', hs: 'haskell', groovy: 'groovy',
  gradle: 'groovy', ps1: 'powershell', psm1: 'powershell', erl: 'erlang', hrl: 'erlang', clj: 'clojure',
  cljs: 'clojure', cljc: 'clojure', edn: 'clojure', jl: 'julia', elm: 'elm', ml: 'ocaml', mli: 'ocaml', fs: 'fsharp',
  fsi: 'fsharp', fsx: 'fsharp', cr: 'crystal', tcl: 'tcl', pas: 'pascal', vb: 'vb', f90: 'fortran', f95: 'fortran',
  f03: 'fortran', sv: 'verilog', svh: 'verilog', vhd: 'vhdl', vhdl: 'vhdl', coffee: 'coffeescript', hx: 'haxe',
  styl: 'stylus', pug: 'pug', j2: 'jinja2', jinja: 'jinja2', scm: 'scheme', ss: 'scheme', lisp: 'commonlisp',
  cl: 'commonlisp', feature: 'gherkin', ini: 'properties', cfg: 'properties', properties: 'properties',
  cmake: 'cmake', diff: 'diff', patch: 'diff', dockerfile: 'dockerfile',
};

/** Files known by their whole name. */
const NAMES: Record<string, string> = {
  'go.mod': 'gomod', 'go.work': 'gomod', Dockerfile: 'dockerfile', Containerfile: 'dockerfile',
  'CMakeLists.txt': 'cmake', Gemfile: 'ruby', Rakefile: 'ruby', Jenkinsfile: 'groovy', '.bashrc': 'shell',
  '.bash_profile': 'shell', '.zshrc': 'shell', '.profile': 'shell', '.envrc': 'shell', '.editorconfig': 'properties',
  '.gitconfig': 'properties', 'nginx.conf': 'nginx',
};

export function languageOf(path: string): string | undefined {
  const base = posix.basename(path);
  const named = Object.hasOwn(NAMES, base) ? NAMES[base] : undefined;
  if (named) return named;
  if (base.startsWith('Dockerfile.')) return 'dockerfile';
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  return Object.hasOwn(LANGUAGES, ext) ? LANGUAGES[ext] : undefined;
}

export function classify(path: string, binary: boolean): FileClass {
  const base = posix.basename(path);
  if (binary) return 'binary';
  if (LOCKFILES.has(base)) return 'lockfile';
  if (MANIFESTS.has(base) || /^requirements.*\.txt$/.test(base) || base.endsWith('.gemspec')) return 'manifest';
  if (/(_test\.go|\.(test|spec)\.[cm]?[jt]sx?|_test\.py|_spec\.rb|Test\.java|Tests?\.kt)$/.test(base)) return 'test';
  if (/^test_.*\.py$/.test(base) || /(^|\/)(__tests__|__mocks__)\//.test(path)) return 'test';
  if (/\.snap$|\.golden$|(^|\/)(__snapshots__|testdata)\//.test(path)) return 'snapshot';
  if (/\.(md|mdx|rst|adoc)$/i.test(base) || /^(LICENSE|CHANGELOG|AUTHORS|CODEOWNERS)/.test(base)) return 'docs';
  if (/\.sql$/i.test(base)) return 'sql';
  if (/\.(ya?ml|toml|ini|cfg|conf|properties|env)$/i.test(base) || base.startsWith('.') || base === 'Dockerfile' || base === 'Makefile' || /(^|\/)\.github\//.test(path)) {
    return 'config';
  }
  return 'source';
}
