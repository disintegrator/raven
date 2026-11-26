// Approximate navigation narrowed by the file a name was clicked in. Each fixture has same-named
// decoys elsewhere in the repository, which a bare text search would offer as the definition.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { NavResult } from '@paseo-review/protocol';
import { ReviewEngine } from '../src/index.ts';
import { goImportTarget, tsImportTarget } from '../src/nav/project.ts';
import { goImportFor, goImports, goLocalDecl, goOrigin, siteAt, tsImports, tsLocalDecl } from '../src/nav/site.ts';
import { fixture } from './fixture.ts';

const stateRoot = mkdtempSync(join(tmpdir(), 'paseo-review-state-'));
const engine = new ReviewEngine({ stateRoot });
after(() => engine.dispose());

const at = (r: NavResult) => r.definitions.map((d) => `${d.path}:${d.line}`);

test('what is in front of a name', () => {
  assert.deepEqual(siteAt('\tscanner := bufio.NewScanner(f)', 'NewScanner'), { selector: true, qualifier: 'bufio' });
  assert.deepEqual(siteAt('\trows, err := l.repo.GetActive(ctx)', 'GetActive'), { selector: true }, 'a field of a value is not a package');
  assert.deepEqual(siteAt('\tjson.NewDecoder(bytes.NewReader(out)).Decode(&m)', 'Decode'), { selector: true, callee: 'json.NewDecoder' });
  assert.deepEqual(siteAt('\treturn helper(lines)', 'helper'), { selector: false });
  assert.deepEqual(siteAt('a?.b', 'b'), { selector: true, qualifier: 'a' });
  // The column picks the occurrence: the second `x` here follows `p.`.
  assert.deepEqual(siteAt('x := p.x', 'x', 7), { selector: true, qualifier: 'p' });
  assert.deepEqual(siteAt('x := p.x', 'x', 0), { selector: false });
});

test('Go imports, and the name each is used by', () => {
  const text = 'package a\n\nimport "fmt"\n\nimport (\n\t"bufio"\n\tyaml "gopkg.in/yaml.v3"\n\t_ "embed"\n\t"github.com/jackc/pgx/v5"\n\t"github.com/mattn/go-sqlite3"\n)\n\nfunc main() {}\n';
  const imports = goImports(text);
  assert.deepEqual(imports.map((i) => i.path), ['fmt', 'bufio', 'gopkg.in/yaml.v3', 'github.com/jackc/pgx/v5', 'github.com/mattn/go-sqlite3']);
  assert.equal(goImportFor('yaml', imports), 'gopkg.in/yaml.v3');
  assert.equal(goImportFor('pgx', imports), 'github.com/jackc/pgx/v5');
  assert.equal(goImportFor('sqlite3', imports), 'github.com/mattn/go-sqlite3');
  assert.equal(goImportFor('scanner', imports), undefined);
});

test('where a Go value comes from', () => {
  const lines = [
    'func (t *tracker) run(ctx context.Context, n int) {',
    '\tf, err := os.Open(name)',
    '\tvar buf bytes.Buffer',
    '\tfor _, item := range items {',
    '\t\tw := &tabwriter.Writer{}',
    '\t\tuse(t, f, buf, ctx, item, w, n)',
    '\t}',
    '}',
  ];
  assert.deepEqual(goOrigin(lines, 5, 'f'), { kind: 'package', qualifier: 'os', certain: false, via: 'f comes from os.Open' });
  assert.deepEqual(goOrigin(lines, 5, 'buf'), { kind: 'package', qualifier: 'bytes', certain: true, via: 'buf is a bytes.Buffer' });
  assert.deepEqual(goOrigin(lines, 5, 'ctx'), { kind: 'package', qualifier: 'context', certain: true, via: 'ctx is a context.Context' });
  assert.deepEqual(goOrigin(lines, 5, 'w'), { kind: 'package', qualifier: 'tabwriter', certain: true, via: 'w is a tabwriter.Writer' });
  assert.deepEqual(goOrigin(lines, 5, 't'), { kind: 'local', via: 't is a tracker' });
  assert.equal(goOrigin(lines, 5, 'item'), undefined, 'a range variable says nothing about its type');
  assert.equal(goOrigin(lines, 5, 'n'), undefined, 'a builtin type has no package');
  assert.equal(goLocalDecl(lines, 5, 'missing'), undefined);
  assert.equal(goLocalDecl(['}', '', 'func b() {', '\tuse(x)', '}'], 3, 'x'), undefined, 'the search stops at the top of the function');
});

test('TypeScript imports and local declarations', () => {
  const text = "import React, { useState as useS, type FC } from 'react';\nimport * as z from 'zod';\nconst { join } = require('node:path');\n";
  const imports = tsImports(text);
  assert.deepEqual(Object.fromEntries(imports), {
    React: { spec: 'react', imported: 'default' },
    useS: { spec: 'react', imported: 'useState' },
    FC: { spec: 'react', imported: 'FC' },
    z: { spec: 'zod', imported: '*' },
    join: { spec: 'node:path', imported: 'join' },
  });
  const lines = ['function f(a: string, { b }: Opts) {', '  const [c, d] = pair();', '  for (const e of list) {', '    use(a, b, c, d, e);', '  }', '}'];
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((n) => tsLocalDecl(lines, 3, n)), [0, 0, 1, 1, 2]);
});

test('where an import points', () => {
  const modules = [{ path: 'example.com/app', dir: '' }, { path: 'example.com/app/tools', dir: 'tools/' }];
  assert.deepEqual(goImportTarget('example.com/app/risk', modules), { where: 'repo', dir: 'risk/' });
  assert.deepEqual(goImportTarget('example.com/app/tools/gen', modules), { where: 'repo', dir: 'tools/gen/' }, 'the nested module wins');
  assert.deepEqual(goImportTarget('example.com/app', modules), { where: 'repo', dir: '' });
  assert.deepEqual(goImportTarget('net/http', modules), { where: 'std', module: 'net/http', certain: true });
  assert.deepEqual(goImportTarget('github.com/jackc/pgx/v5', modules), { where: 'dependency', module: 'github.com/jackc/pgx/v5', certain: true });

  const index = { goModules: [], jsPackages: new Map([['@acme/sdk', 'sdk/']]), jsDeps: new Set(['react']) };
  assert.deepEqual(tsImportTarget('react/jsx-runtime', 'web/a.ts', index), { where: 'dependency', module: 'react', certain: true });
  assert.deepEqual(tsImportTarget('left-pad', 'web/a.ts', index), { where: 'dependency', module: 'left-pad', certain: false });
  assert.deepEqual(tsImportTarget('node:fs', 'web/a.ts', index), { where: 'std', module: 'node:fs', certain: true });
  assert.deepEqual(tsImportTarget('@acme/sdk/models', 'web/a.ts', index), { where: 'repo', dir: 'sdk/' });
  assert.deepEqual(tsImportTarget('@/lib/x', 'web/a.ts', index), { where: 'alias', suffix: 'lib/x' });
  const rel = tsImportTarget('../lib/util.js', 'web/src/a.ts', index);
  assert.ok(rel.where === 'repo' && 'files' in rel && rel.files.includes('web/lib/util.ts') && rel.files.includes('web/lib/util/index.ts'));
});

function goRepo() {
  const repo = fixture();
  repo.commit('init', { 'README.md': 'app\n' });
  repo.commit('add the app', {
    'go.mod': 'module example.com/app\n\ngo 1.22\n',
    'app/scan.go': [
      'package app', '', 'import (', '\t"bufio"', '\t"os"', '', '\t"example.com/app/risk"', '\tyaml "gopkg.in/yaml.v3"', ')', '',
      'func Read(path string) ([]string, error) {', // 11
      '\tf, err := os.Open(path)',
      '\tif err != nil {', '\t\treturn nil, err', '\t}',
      '\tdefer f.Close()', // 16
      '\tvar lines []string', // 17
      '\tscanner := bufio.NewScanner(f)', // 18
      '\tfor scanner.Scan() {', // 19
      '\t\tlines = append(lines, scanner.Text())', // 20
      '\t}',
      '\ts := risk.NewScanner()', // 22
      '\ts.Scan()', // 23
      '\t_ = yaml.Marshal', // 24
      '\treturn lines, helper(lines)', // 25
      '}', '',
      'func helper(lines []string) error { return nil }', // 28
      '',
    ].join('\n'),
    'risk/scanner.go': 'package risk\n\ntype Scanner struct{ n int }\n\nfunc NewScanner() *Scanner { return &Scanner{} }\n\nfunc (s *Scanner) Scan() bool { return false }\n',
    'other/scan.go': 'package other\n\nfunc NewScanner() {}\n\nfunc helper() {}\n\nfunc (o *O) Close() error { return nil }\n',
  });
  return repo;
}

test('Go: a name from the standard library or a dependency is outside, not a same-named function here', async () => {
  const repo = goRepo();
  const s = await engine.open({ dir: repo.dir, base: 'HEAD~1', head: 'HEAD' });
  const P = 'app/scan.go';
  const ns = await engine.lookup(s.id, 'NewScanner', { path: P, line: 18 });
  assert.deepEqual(ns.definitions, []);
  assert.equal(ns.outside?.module, 'bufio');
  assert.equal(ns.outside?.kind, 'std');
  assert.equal(ns.outside?.certain, true);
  assert.equal(ns.outside?.docs, 'https://pkg.go.dev/bufio#NewScanner');
  assert.deepEqual(ns.references.map((r) => `${r.path}:${r.line}`), [`${P}:18`], 'only bufio.NewScanner uses');

  const scan = await engine.lookup(s.id, 'Scan', { path: P, line: 19 });
  assert.deepEqual(scan.definitions, []);
  assert.equal(scan.outside?.certain, false);
  assert.equal(scan.outside?.via, 'scanner comes from bufio.NewScanner');
  assert.deepEqual(scan.sameName?.map((d) => `${d.path}:${d.line}`), ['risk/scanner.go:7'], 'shown in case it is the one');

  const close = await engine.lookup(s.id, 'Close', { path: P, line: 16 });
  assert.equal(close.outside?.module, 'os');
  const marshal = await engine.lookup(s.id, 'Marshal', { path: P, line: 24 });
  assert.deepEqual([marshal.outside?.module, marshal.outside?.kind], ['gopkg.in/yaml.v3', 'dependency']);
  repo.cleanup();
});

test('Go: a package of this repository, this package, and a local are each looked for in their place', async () => {
  const repo = goRepo();
  const s = await engine.open({ dir: repo.dir, base: 'HEAD~1', head: 'HEAD' });
  const P = 'app/scan.go';
  const ns = await engine.lookup(s.id, 'NewScanner', { path: P, line: 22 });
  assert.deepEqual(at(ns), ['risk/scanner.go:5'], 'not other/scan.go');
  assert.equal(ns.scope, 'package risk');
  const scan = await engine.lookup(s.id, 'Scan', { path: P, line: 23 });
  assert.deepEqual(at(scan), ['risk/scanner.go:7'], 's comes from risk.NewScanner');
  const helper = await engine.lookup(s.id, 'helper', { path: P, line: 25 });
  assert.deepEqual(at(helper), [`${P}:28`], 'not other/scan.go');
  const lines = await engine.lookup(s.id, 'lines', { path: P, line: 20 });
  assert.deepEqual(at(lines), [`${P}:17`]);
  assert.ok(lines.references.every((r) => r.path === P && r.line <= 26), 'uses inside the function only');
  const param = await engine.lookup(s.id, 'path', { path: P, line: 12 });
  assert.deepEqual(at(param), [`${P}:11`]);
  // Without a place, the search is as wide as before.
  assert.equal((await engine.lookup(s.id, 'NewScanner')).definitions.length, 2);
  repo.cleanup();
});

test('TypeScript: imports decide where a name is, and names declared here stay here', async () => {
  const repo = fixture();
  repo.commit('init', { 'README.md': 'web\n' });
  repo.commit('add the app', {
    'package.json': JSON.stringify({ name: 'web', dependencies: { react: '^18.0.0', zod: '^3.0.0' } }),
    'src/app.tsx': [
      "import { useState } from 'react';",
      "import * as z from 'zod';",
      "import { helper as help } from './util';",
      "import Button from '@/components/Button';",
      '',
      'export function App() {',
      '  const [count, setCount] = useState(0);', // 7
      '  const schema = z.object({});', // 8
      '  help();', // 9
      '  return <Button onClick={() => setCount(count + 1)} />;', // 10
      '}',
      '',
    ].join('\n'),
    'src/util.ts': 'export function helper() {}\n',
    'src/components/Button.tsx': 'export default function Button(props: { onClick(): void }) { return null; }\n',
    'src/other.ts': 'export function useState() {}\nexport function helper() {}\nexport function object() {}\nexport function Button() {}\nexport const count = 1;\n',
  });
  const s = await engine.open({ dir: repo.dir, base: 'HEAD~1', head: 'HEAD' });
  const P = 'src/app.tsx';
  const useState = await engine.lookup(s.id, 'useState', { path: P, line: 7 });
  assert.deepEqual([useState.outside?.module, useState.outside?.kind, useState.definitions.length], ['react', 'dependency', 0]);
  const object = await engine.lookup(s.id, 'object', { path: P, line: 8 });
  assert.equal(object.outside?.module, 'zod');
  assert.deepEqual(at(await engine.lookup(s.id, 'help', { path: P, line: 9 })), ['src/util.ts:1'], 'renamed import: its definition by its own name');
  assert.deepEqual(at(await engine.lookup(s.id, 'Button', { path: P, line: 10 })), ['src/components/Button.tsx:1'], 'a path alias, followed by its tail');
  assert.deepEqual(at(await engine.lookup(s.id, 'count', { path: P, line: 10 })), [`${P}:7`], 'declared here, not the export in other.ts');
  repo.cleanup();
});
