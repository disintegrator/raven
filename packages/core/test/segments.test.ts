import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { Segment } from '@paseo-review/protocol';
import { buildSegments, fingerprint, ReviewEngine } from '../src/index.ts';
import { fixture } from './fixture.ts';

const engine = new ReviewEngine();
after(() => engine.dispose());

const BASE = `package cert

import "time"

// decide is the step a node takes.
func decide(now time.Time) int {
	return 0
}

func gone() {}

type state struct {
	phase int
}

func (s *state) apply() {}
`;

const HEAD = `package cert

import "time"

// decide is the step a node takes at now.
func decide(now time.Time) int {
	return 0
}

type state struct {
	phase int
}

func (s *state) apply() {
	s.phase++
}

func (s *state) reset() {}
`;

async function segmentsFor(files: Record<string, [string | undefined, string | undefined]>): Promise<Segment[]> {
  const repo = fixture();
  repo.commit('base', Object.fromEntries(Object.entries(files).filter(([, [b]]) => b !== undefined).map(([p, [b]]) => [p, b!])));
  repo.git('checkout', '--quiet', '-b', 'feature');
  repo.commit('change', Object.fromEntries(Object.entries(files).map(([p, [, h]]) => [p, h ?? null])));
  const s = await engine.open({ dir: repo.dir, base: 'main', head: 'feature' });
  const segments = engine.segments(s.id);
  for (const f of s.files.filter((x) => x.disposition === 'shown')) {
    const mine = segments.filter((x) => x.path === f.path);
    assert.equal(mine.reduce((n, x) => n + x.additions, 0), f.additions, `${f.path}: every added line is in exactly one segment`);
    assert.equal(mine.reduce((n, x) => n + x.deletions, 0), f.deletions, `${f.path}: every removed line is in exactly one segment`);
  }
  repo.cleanup();
  return segments;
}

test('Go changes are cut per declaration, doc comments included', async () => {
  const segments = await segmentsFor({ 'cert/cert.go': [BASE, HEAD] });
  assert.deepEqual(
    segments.map((s) => [s.name, s.kind, s.additions, s.deletions]),
    [
      ['decide', 'func', 1, 1],
      ['gone', 'func', 0, 2],
      ['(*state).apply', 'method', 4, 1],
      ['(*state).reset', 'method', 1, 0],
    ],
  );
  const gone = segments.find((s) => s.name === 'gone')!;
  assert.equal(gone.head, undefined);
  assert.deepEqual(gone.base, [10, 11]);
  assert.equal(segments[0]!.key, 'cert/cert.go#decide');
});

test('appending a function does not mark the one above it as changed', async () => {
  const base = 'package x\n\nfunc a() {}\n';
  const segments = await segmentsFor({ 'x.go': [base, base + '\nfunc b() {}\n'] });
  assert.deepEqual(segments.map((s) => [s.name, s.additions]), [['b', 2]]);
});

test('a new file becomes one segment per declaration that together cover it', async () => {
  const segments = await segmentsFor({ 'cert/cert.go': [undefined, HEAD] });
  assert.deepEqual(segments.map((s) => s.name), ['~package', '~imports', 'decide', 'state', '(*state).apply', '(*state).reset']);
  assert.deepEqual(segments.map((s) => s.head), [[1, 2], [3, 4], [5, 9], [10, 13], [14, 17], [18, 18]]);
});

test('sqlc queries, Markdown sections and TypeScript exports have outlines', async () => {
  const segments = await segmentsFor({
    'q.sql': ['-- name: GetA :one\nSELECT 1;\n', '-- name: GetA :one\nSELECT 2;\n\n-- name: ListB :many\nSELECT 3;\n'],
    'README.md': ['# Tool\n\nIntro.\n', '# Tool\n\nIntro.\n\n## Setup\n\nRun it.\n'],
    'src/a.ts': ['export function f() {}\n', 'export function f() {}\n\nexport const g = 1, h = 2;\nexport interface Shape { a: number }\n'],
  });
  const names = (path: string) => segments.filter((s) => s.path === path).map((s) => `${s.kind}:${s.name}`);
  assert.deepEqual(names('q.sql'), ['query:GetA', 'query:ListB']);
  // The only change in 'Tool' is a blank line, which folds into the new section.
  assert.deepEqual(names('README.md'), ['section:Setup']);
  assert.deepEqual(names('src/a.ts'), ['const:(g,h)', 'interface:Shape']);
});

test('files without an outline are one segment', () => {
  const [s] = buildSegments({ path: 'deploy.yaml', language: 'yaml', added: [[2, 3]], removed: [[2, 2]], headText: 'a: 1\nb: 2\nc: 3\n', baseText: 'a: 1\nb: 1\n' });
  assert.deepEqual([s!.key, s!.kind, s!.additions, s!.deletions], ['deploy.yaml#~file', 'file', 2, 1]);
});

test('repeated names get stable ordinals', () => {
  const text = 'package x\n\nvar _ A = (*T)(nil)\n\nvar _ = 1\n\nfunc init() {}\n\nfunc init() {}\n';
  const keys = buildSegments({ path: 'x.go', language: 'go', added: [[1, 10]], removed: [], headText: text }).map((s) => s.key);
  assert.deepEqual(keys, ['x.go#~package', 'x.go#_ A = (*T)(nil)', 'x.go#_ = 1', 'x.go#init', 'x.go#init~2']);
});

test('fingerprints ignore trailing whitespace and trailing blank lines', () => {
  assert.equal(fingerprint(['func a() {}  ', '', '']), fingerprint(['func a() {}']));
  assert.notEqual(fingerprint(['func a() {}']), fingerprint(['func a() { }']));
});
