import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChangedFile, Segment } from '@raven/protocol';
import { decisionInWords, fileName, fileProgress, folderOf, outlineGroups, outlineOrder, progressOf, segmentsByPath, unitKind, unitName } from '../src/index.ts';

const file = (path: string, additions: number, deletions = 0, over: Partial<ChangedFile> = {}): ChangedFile => ({
  path, status: 'modified', additions, deletions, binary: false, class: 'source', generated: false, disposition: 'shown', decidedBy: { kind: 'default' }, ...over,
});
const unit = (path: string, name: string, additions: number, deletions = 0): Segment => ({
  key: `${path}#${name}`, path, name, kind: 'func', fingerprint: name, added: [], removed: [], additions, deletions,
});
const paths = (groups: ReturnType<typeof outlineGroups>) => groups.map((g) => `${g.dir || '.'} ${g.lines}: ${g.files.map((f) => fileName(f.path)).join(' ')}`);

const FILES = [
  file('web/app.ts', 1),
  file('server/calc_test.go', 30, 0, { class: 'test' }),
  file('server/calc.go', 4, 2),
  file('server/big.go', 10, 5),
  file('server/notes.md', 20, 0, { class: 'docs' }),
  file('README.md', 3, 0, { class: 'docs' }),
];

test('a path is a folder, with its slash, and a name', () => {
  assert.deepEqual([folderOf('server/gen/calc.go'), fileName('server/gen/calc.go')], ['server/gen/', 'calc.go']);
  assert.deepEqual([folderOf('README.md'), fileName('README.md')], ['', 'README.md']);
});

test('the outline groups by folder, the largest change first, and reads code before what is neither code nor test, and tests last', () => {
  const groups = outlineGroups('outline', FILES);
  assert.deepEqual(paths(groups), ['server/ 71: big.go calc.go notes.md calc_test.go', '. 3: README.md', 'web/ 1: app.ts']);
  assert.deepEqual(outlineOrder(groups).map((f) => f.path), ['server/big.go', 'server/calc.go', 'server/notes.md', 'server/calc_test.go', 'README.md', 'web/app.ts']);
});

test('the files view lists by path, as a file tree does', () => {
  assert.deepEqual(paths(outlineGroups('files', FILES)), ['. 3: README.md', 'server/ 71: big.go calc_test.go calc.go notes.md', 'web/ 1: app.ts']);
});

test('grouping leaves the list it was given as it was', () => {
  const before = FILES.map((f) => f.path);
  outlineGroups('outline', FILES);
  outlineGroups('files', FILES);
  assert.deepEqual(FILES.map((f) => f.path), before);
});

test('progress counts the changed lines of the units that are viewed', () => {
  const units = [unit('a.go', 'One', 4, 2), unit('a.go', 'Two', 3), unit('b.go', 'Three', 1)];
  assert.deepEqual(progressOf(units, {}), { done: 0, total: 10, percent: 0, folded: 0 });
  // A unit that changed after it was viewed is to be read again: it does not count.
  assert.deepEqual(progressOf(units, { 'a.go#One': 'viewed', 'a.go#Two': 'changed' }), { done: 6, total: 10, percent: 60, folded: 0 });
  assert.deepEqual(progressOf([], {}), { done: 0, total: 0, percent: 0, folded: 0 });
});

test('a file is done when every unit of it is viewed, and changed when one changed since', () => {
  const byPath = segmentsByPath([unit('a.go', 'One', 1), unit('b.go', 'Three', 1), unit('a.go', 'Two', 1)]);
  assert.deepEqual(byPath.get('a.go')!.map((u) => u.name), ['One', 'Two']);
  const a = byPath.get('a.go')!;
  assert.deepEqual(fileProgress(a, { 'a.go#One': 'viewed' }), { done: false, changed: false });
  assert.deepEqual(fileProgress(a, { 'a.go#One': 'viewed', 'a.go#Two': 'viewed' }), { done: true, changed: false });
  assert.deepEqual(fileProgress(a, { 'a.go#One': 'viewed', 'a.go#Two': 'changed' }), { done: false, changed: true });
  // A file with no units has nothing to view: it is never done.
  assert.deepEqual(fileProgress([], {}), { done: false, changed: false });
});

test('a unit named with a tilde reads as its kind alone', () => {
  const imports: Segment = { ...unit('a.go', '~imports', 1), kind: 'imports' };
  assert.deepEqual([unitName(imports), unitKind(imports)], ['imports', '']);
  assert.deepEqual([unitName(unit('a.go', 'One', 1)), unitKind(unit('a.go', 'One', 1))], ['One', 'func']);
});

test('why a file is shown or skipped is said in words', () => {
  assert.equal(decisionInWords({ kind: 'default' }), 'Hand-written');
  assert.equal(decisionInWords({ kind: 'lockfile' }), 'Lockfile (built-in list)');
  assert.equal(decisionInWords({ kind: 'override', value: 'show' }), 'Shown for this review only');
  assert.equal(
    decisionInWords({ kind: 'attribute', attribute: 'review', value: 'skip', scope: 'mine', file: '.git/info/attributes', line: 3, pattern: '*.snap' }),
    'review=skip from *.snap in .git/info/attributes:3 (yours, this repository)',
  );
});
