// The real language servers, when they are installed here: gopls on a small Go module and the
// TypeScript 7 server on a small project. Skipped where a server is missing. Neither reaches the
// network: Go is told to use only what is on this machine.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PreciseAnswer } from '@paseo-review/protocol';
import { defaultSettings, serverFor, type Settings } from '../src/config/config.ts';
import { ReviewEngine } from '../src/engine.ts';
import { which } from '../src/lsp/resolve.ts';
import { fixture } from './fixture.ts';

const stateRoot = mkdtempSync(join(tmpdir(), 'raven-servers-'));
const gopls = await which('gopls', process.env.PATH);
const go = await which('go', process.env.PATH);
const TSC = fileURLToPath(new URL('../../../node_modules/.bin/tsc', import.meta.url));
const tsMajor = existsSync(TSC) ? Number(/Version (\d+)/.exec(execFileSync(TSC, ['--version'], { encoding: 'utf8' }))?.[1] ?? 0) : 0;

const engines: ReviewEngine[] = [];
function engine(change: (s: Settings) => void) {
  const s = defaultSettings(join(stateRoot, 'config.toml'));
  s.lsp.environment = 'none';
  change(s);
  const e = new ReviewEngine({ stateRoot, settings: s, lsp: { tickMs: 3_600_000 } });
  engines.push(e);
  return e;
}
after(async () => {
  await Promise.all(engines.map((e) => e.dispose()));
});

/** Asks until the server has answered: a real one reads the project first. */
async function precise(e: ReviewEngine, id: string, name: string, from: { path: string; line: number; col?: number }): Promise<PreciseAnswer> {
  let answer = await e.precise(id, name, from, 20_000);
  for (let i = 0; i < 6 && answer.status === 'pending'; i++) answer = await e.precise(id, name, from, 20_000);
  return answer;
}
const at = (text: string, needle: string, name = needle) => {
  const lines = text.split('\n');
  const line = lines.findIndex((l) => l.includes(needle));
  return { line: line + 1, col: lines[line]!.indexOf(needle) + needle.indexOf(name) };
};

const SHAPE = `package shapes

// Shape is anything with an area.
type Shape interface {
	Area() int
}

// Measure adds up the areas.
func Measure(shapes ...Shape) int {
	total := 0
	for _, s := range shapes {
		total += s.Area()
	}
	return total
}
`;
const SQUARE = 'package shapes\n\ntype Square struct{ side int }\n\nfunc (s Square) Area() int { return s.side * s.side }\n';
const CIRCLE = `package shapes

import (
	"bufio"
	"strings"
)

type Circle struct{ r int }

func (c Circle) Area() int { return 3 * c.r * c.r }

// Count reads one number per line.
func Count(text string) int {
	scanner := bufio.NewScanner(strings.NewReader(text))
	n := 0
	for scanner.Scan() {
		n++
	}
	return n + Measure(Circle{1}, Square{2})
}
`;

test('gopls: definitions, implementers split by the change, and the source of a standard library name', { skip: !gopls || !go ? 'gopls or go is not installed' : false, timeout: 180_000 }, async () => {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/shapes\n\ngo 1.21\n', 'shape.go': SHAPE, 'square.go': SQUARE });
  repo.git('branch', 'base');
  repo.commit('second', { 'circle.go': CIRCLE });
  // Only what is on this machine: no module downloads, no other Go toolchain fetched.
  const e = engine((s) => { serverFor(s, 'go')!.env = { GOPROXY: 'off', GOFLAGS: '-mod=mod', GOTOOLCHAIN: 'local' }; });
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });

  const measure = await precise(e, set.id, 'Measure', { path: 'circle.go', ...at(CIRCLE, 'Measure(Circle', 'Measure') });
  assert.equal(measure.status, 'ready', measure.note);
  assert.match(measure.server!, /^gopls \d/);
  const m = measure.result!;
  assert.deepEqual(m.definitions.map((d) => [d.path, d.line, d.inChange]), [['shape.go', 9, false]]);
  // A text search also finds the comment above the function; the server does not.
  assert.deepEqual(m.references.map((r) => [r.path, r.line, r.changed]), [['circle.go', 19, true]]);
  assert.match(m.hover!.signature!, /func Measure\(shapes \.\.\.Shape\) int/);
  assert.match(m.hover!.doc!, /Measure adds up the areas/);
  assert.equal(m.gaps, undefined, 'a function has no implementations: that is not a gap');

  const shape = (await precise(e, set.id, 'Shape', { path: 'shape.go', ...at(SHAPE, 'type Shape', 'Shape') })).result!;
  assert.deepEqual(shape.implementations!.map((i) => [i.path, i.line, i.changed, i.inChange]), [['circle.go', 8, true, true], ['square.go', 3, false, false]]);

  const scanner = (await precise(e, set.id, 'NewScanner', { path: 'circle.go', ...at(CIRCLE, 'NewScanner') })).result!;
  assert.deepEqual(scanner.definitions, []);
  assert.deepEqual(scanner.outside, { module: 'bufio', kind: 'std', certain: true, docs: 'https://pkg.go.dev/bufio#NewScanner' });
  assert.equal(scanner.outsideSource!.label, 'bufio/scan.go');
  assert.ok(scanner.outsideSource!.lines.some((l) => l.startsWith('func NewScanner(r io.Reader) *Scanner')));
  assert.match(scanner.hover!.signature!, /func bufio\.NewScanner\(r io\.Reader\) \*bufio\.Scanner/);

  // A local name: the server knows which scanner this is.
  const local = (await precise(e, set.id, 'scanner', { path: 'circle.go', ...at(CIRCLE, 'scanner.Scan', 'scanner') })).result!;
  assert.deepEqual(local.definitions.map((d) => [d.path, d.line]), [['circle.go', 14]]);

  const status = await e.lspStatus(set.id);
  assert.deepEqual(status.servers.map((s) => [s.name, s.state, s.folder, s.files]), [['go', 'ready', '.', 1]]);
});

const TS_SHAPES = `export interface Shape {
  area(): number;
}

/** Adds up the areas. */
export function measure(...shapes: Shape[]): number {
  return shapes.reduce((n, s) => n + s.area(), 0);
}
`;
const TS_CIRCLE = `import { readFileSync } from 'node:fs';
import { measure, type Shape } from './shapes.ts';

export class Circle implements Shape {
  constructor(private readonly r: number) {}
  area(): number {
    return 3 * this.r * this.r;
  }
}

export function count(file: string): number {
  return readFileSync(file, 'utf8').split('\\n').length + measure(new Circle(1));
}
`;

test('the TypeScript server: a definition in another file, implementers, and a built-in', { skip: tsMajor < 7 ? 'TypeScript 7 or later is not installed here' : false, timeout: 180_000 }, async () => {
  const repo = fixture();
  repo.commit('first', {
    'package.json': '{ "name": "shapes", "type": "module", "private": true }\n',
    'tsconfig.json': '{ "compilerOptions": { "target": "es2023", "module": "nodenext", "strict": true, "noEmit": true, "allowImportingTsExtensions": true, "types": [] }, "include": ["src"] }\n',
    'src/shapes.ts': TS_SHAPES,
  });
  repo.git('branch', 'base');
  repo.commit('second', { 'src/circle.ts': TS_CIRCLE });
  // This repository's own TypeScript, by its full path: the fixture has no node_modules to find one in.
  const e = engine((s) => { serverFor(s, 'typescript')!.commands = [[TSC, '--lsp', '--stdio']]; });
  const set = await e.open({ dir: repo.dir, base: 'base', head: 'HEAD' });

  const measure = await precise(e, set.id, 'measure', { path: 'src/circle.ts', ...at(TS_CIRCLE, 'measure(new', 'measure') });
  assert.equal(measure.status, 'ready', measure.note);
  assert.match(measure.server!, /^typescript-go \d/);
  const m = measure.result!;
  assert.deepEqual(m.definitions.map((d) => [d.path, d.line, d.inChange]), [['src/shapes.ts', 6, false]]);
  assert.ok(m.references.some((r) => r.path === 'src/circle.ts' && r.line === 12 && r.changed));
  assert.match(m.hover!.signature!, /function measure\(\.\.\.shapes: Shape\[\]\): number/);
  assert.match(m.hover!.doc!, /Adds up the areas/);

  const shape = (await precise(e, set.id, 'Shape', { path: 'src/shapes.ts', ...at(TS_SHAPES, 'interface Shape', 'Shape') })).result!;
  assert.deepEqual(shape.implementations!.map((i) => [i.path, i.line, i.changed]), [['src/circle.ts', 4, true]]);

  // A file ending the row serves under another name: a .tsx file is "typescriptreact" to the server.
  const status = await e.lspStatus(set.id);
  assert.deepEqual(status.servers.map((s) => [s.name, s.state, s.languages]), [['typescript', 'ready', ['typescript']]]);
});
