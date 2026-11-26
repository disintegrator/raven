import { posix } from 'node:path';
import type { FileClass } from '@paseo-review/protocol';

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
  cjs: 'javascript', jsx: 'jsx', py: 'python', rs: 'rust', java: 'java', kt: 'kotlin', rb: 'ruby', php: 'php',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', swift: 'swift', sql: 'sql', md: 'markdown',
  mdx: 'markdown', yaml: 'yaml', yml: 'yaml', json: 'json', toml: 'toml', sh: 'shell', bash: 'shell',
  zsh: 'shell', proto: 'protobuf', css: 'css', html: 'html',
};

export function languageOf(path: string): string | undefined {
  const base = posix.basename(path);
  if (base === 'go.mod' || base === 'go.work') return 'gomod';
  if (base === 'Dockerfile') return 'dockerfile';
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  return LANGUAGES[ext];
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
