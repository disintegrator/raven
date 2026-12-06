import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment, FileView, Inquiry, Segment } from '@raven/protocol';
import { atOrPast, codeItems, rowsBetween, escapeHtml, findHits, foldsIn, lineAt, lineKey, piecesHtml, piecesOf, stepHit, windowAround } from '../src/model/code.ts';
import { highlight } from '@raven/core';
import { tokenLines } from '../src/model/highlight.ts';
import { notedLines, notesOf } from '../src/model/notes.ts';
import { allRows, diffRows, foldRows } from '../src/model/rows.ts';

/** A text's tokens as the page has them: coloured by the engine, read by the page (decision 0019). */
const highlightLines = (language: string, text: string) => tokenLines(text.split('\n'), highlight(language, text));
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
const view = (over: Partial<FileView>): FileView => ({ path: 'x.go', added: [], removed: [], segments: [], ...over });
const unit = (name: string, head: [number, number] | undefined, base?: [number, number]): Segment => ({
  key: `x.go#${name}`, path: 'x.go', name, kind: 'func', fingerprint: name, ...(head ? { head } : {}), ...(base ? { base } : {}), added: [], removed: [], additions: 1, deletions: 0,
});
const show = (items: ReturnType<typeof codeItems>) =>
  items.map((i) => (i.kind === 'unit' ? `# ${i.unit.name}` : i.kind === 'gap' ? `~${i.row.count}` : i.kind === 'comment' ? `> ${i.comment.body}` : i.kind === 'note' ? `* ${i.note.stop.body}` : i.kind === 'composer' ? `[${i.at.side} ${i.at.line}]` : i.key));

// Twenty lines; line 10 changed. Units: A is lines 1-5, B lines 8-12.
const oldText = lines(20);
const changed = view({ oldText, newText: oldText.replace('line 10\n', 'line ten\n'), removed: [[10, 10]], added: [[10, 10]], segments: [unit('A', [1, 5], [1, 5]), unit('B', [8, 12], [8, 12])] });

test('the diff folds from the rows of the whole file, and keeps those very rows', () => {
  const all = allRows(changed);
  const folded = foldRows(all, 3);
  assert.deepEqual(folded, diffRows(changed, 3));
  for (const row of folded) if (row.kind === 'line') assert.ok(all.includes(row), 'the same row, not a copy');
  assert.equal(foldsIn(folded), 2);
  assert.equal(foldsIn(all), 0);
});

test("a unit's heading stands before its first changed line, and only once", () => {
  const items = codeItems(diffRows(changed, 3), changed.segments, 'modified');
  assert.deepEqual(show(items), ['~6', 'context:7:7', 'context:8:8', 'context:9:9', '# B', 'remove:10:', 'add::10', 'context:11:11', 'context:12:12', 'context:13:13', '~7']);
  // Unit A has no changed line: no heading, even when the whole file is shown.
  assert.deepEqual(show(codeItems(allRows(changed), changed.segments, 'modified')).filter((s) => s.startsWith('#')), ['# B']);
  // Every key is the only one of its kind.
  const keys = codeItems(allRows(changed), changed.segments, 'modified').map((i) => i.key);
  assert.equal(new Set(keys).size, keys.length);
});

test("in a new file, each unit's heading stands before its first line", () => {
  const added = view({ newText: 'a\nb\nc\n', added: [[1, 3]], segments: [unit('One', [1, 1]), unit('Two', [2, 3])] });
  assert.deepEqual(show(codeItems(allRows(added), added.segments, 'added')), ['# One', 'add::1', '# Two', 'add::2', 'add::3']);
});

test('under each line: the comment being written, then the notes about it, then the comments on it', () => {
  const comment = (id: string, side: 'old' | 'new', line: number, endLine?: number): Comment => ({ id, anchor: { path: 'x.go', side, line, ...(endLine ? { endLine } : {}) }, body: id, quote: '', at: '', sent: false });
  const q: Inquiry = { id: 'q', title: 'Why', author: 'An agent', at: '', stops: [
    { id: 'a', path: 'x.go', line: 9, endLine: 11, body: 'about 9 to 11' }, { id: 'b', path: 'x.go', body: 'about the file' }, { id: 'c', path: 'y.go', line: 11, body: 'elsewhere' },
  ] };
  const said = {
    comments: [comment('on the removed 10', 'old', 10), comment('on the new 10', 'new', 10), comment('on 7 to 11', 'new', 7, 11), comment('on 1, folded away', 'new', 1)],
    notes: notesOf([q], 'x.go'),
    composing: [{ side: 'new', line: 11 } as const, { side: 'old', line: 10 } as const],
  };
  const diff = diffRows(changed, 3);
  const items = codeItems(diff, changed.segments, 'modified', said);
  assert.deepEqual(show(items), [
    '~6', 'context:7:7', 'context:8:8', 'context:9:9', '# B', 'remove:10:', '[old 10]', '> on the removed 10', 'add::10', '> on the new 10',
    'context:11:11', '[new 11]', '* about 9 to 11', '> on 7 to 11', 'context:12:12', 'context:13:13', '~7',
  ]);
  // What is said has keys of its own, as the lines do.
  const keys = items.map((i) => i.key);
  assert.equal(new Set(keys).size, keys.length);
  // A line where nothing is said is the very item it was: the comments change, the lines stay.
  const bare = codeItems(diff, changed.segments, 'modified');
  const row = (list: typeof items, key: string) => list.find((i) => i.key === key && i.kind === 'line');
  assert.ok(row(items, 'context:12:12') && (row(items, 'context:12:12') as { row: unknown }).row === (row(bare, 'context:12:12') as { row: unknown }).row);
  assert.deepEqual([lineAt(allRows(changed)[9]!), lineAt(allRows(changed)[10]!)], [{ side: 'old', line: 10 }, { side: 'new', line: 10 }]);
});

test('the diff keeps a line a note is about in view, with the lines around it', () => {
  const q: Inquiry = { id: 'q', title: 'Why', author: 'An agent', at: '', stops: [{ id: 'a', path: 'x.go', line: 18, body: 'far from the change' }] };
  const all = allRows(changed);
  assert.deepEqual(show(codeItems(foldRows(all, 3, notedLines(notesOf([q], 'x.go'))), changed.segments, 'modified', { notes: notesOf([q], 'x.go') })), [
    '~6', 'context:7:7', 'context:8:8', 'context:9:9', '# B', 'remove:10:', 'add::10', 'context:11:11', 'context:12:12', 'context:13:13',
    '~1', 'context:15:15', 'context:16:16', 'context:17:17', 'context:18:18', '* far from the change', 'context:19:19', 'context:20:20',
  ]);
});

test('find matches whatever the case, and steps round from the last hit to the first', () => {
  const all = allRows(changed);
  const hits = findHits(all, 'LINE 1');
  // line 1, 10 (as it was), 11 to 19; "line ten" is no match.
  assert.deepEqual(hits.map((i) => lineKey(all[i]!)), ['context:1:1', 'remove:10:', ...[11, 12, 13, 14, 15, 16, 17, 18, 19].map((n) => `context:${n}:${n}`)]);
  assert.deepEqual(findHits(all, ''), []);
  assert.deepEqual(findHits(all, 'nowhere'), []);
  assert.deepEqual([stepHit(-1, 1, 3), stepHit(0, 1, 3), stepHit(2, 1, 3), stepHit(0, -1, 3), stepHit(-1, -1, 3), stepHit(-1, 1, 0)], [0, 1, 0, 2, 1, -1]);
});

test('a window about a line has twelve lines before it and forty from it', () => {
  const all = allRows(view({ oldText: lines(100), newText: lines(100) }));
  const around = windowAround(all, 50);
  assert.deepEqual([around.length, around[0]!.newLine, around.at(-1)!.newLine], [52, 38, 89]);
  assert.deepEqual([windowAround(all, 3)[0]!.newLine, windowAround(all, 3).length], [1, 42]);
});

test('a line at or past a place, by whichever numbering both have', () => {
  // A removed line has no new number, an added one no old number.
  assert.equal(atOrPast({ o: 31, n: 31 }, { o: 31, n: 31 }), true);
  assert.equal(atOrPast({ o: 30, n: 30 }, { o: 31, n: 31 }), false);
  assert.equal(atOrPast({ o: 0, n: 35 }, { o: 31, n: 31 }), true);
  assert.equal(atOrPast({ o: 32, n: 0 }, { o: 0, n: 31 }), false);
  assert.equal(atOrPast({ o: 32, n: 0 }, { o: 31, n: 0 }), true);
});

test('a name in a line says where it begins and the name before its dot', () => {
  const [line] = highlightLines('go', 'scanner := bufio.NewScanner(os.Stdin)');
  const names = piecesOf(line!).filter((p) => p.ident).map((p) => `${p.text}@${p.col}${p.qualifier ? ` in ${p.qualifier}` : ''}`);
  assert.deepEqual(names, ['scanner@0', 'bufio@11', 'NewScanner@17 in bufio', 'os@28', 'Stdin@31 in os']);
  // What is not a name is given back as it was.
  assert.equal(piecesOf(line!).map((p) => p.text).join(''), 'scanner := bufio.NewScanner(os.Stdin)');
});

test('a line as HTML: its text made safe, each coloured piece a span, each name with what a lookup needs', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  const [line] = highlightLines('typescript', 'const s = "<b>" + a.b;');
  const html = piecesHtml(piecesOf(line!), (cls) => (cls ? cls.replace(/tok-/g, 'c-') : undefined));
  assert.equal(html, '<span class="c-keyword">const</span> <span class="c-variableName c-definition" data-name="s" data-col="6">s</span> <span class="c-operator">=</span> <span class="c-string">&quot;&lt;b&gt;&quot;</span> <span class="c-operator">+</span> <span class="c-variableName" data-name="a" data-col="18">a</span><span class="c-operator">.</span><span class="c-propertyName" data-name="b" data-col="20" data-q="a">b</span><span class="c-punctuation">;</span>');
  // Plain text stays text: no span for it.
  assert.equal(piecesHtml([{ text: 'a < b' }], () => undefined), 'a &lt; b');
});

test('tokens travel as runs: each line on its own, plain text between runs, and none for a language without colours', () => {
  const text = 'package x\n\nfunc F(a int) string { return "s" }';
  const tokens = highlight('go', text)!;
  assert.deepEqual(tokens.lines.slice(0, 2), [[0, 7, 0, 1, 1, 3], []]);
  assert.equal(tokens.classes[0], 'tok-keyword');
  assert.equal(tokens.classes[3 >> 1], 'tok-variableName tok-definition');
  const drawn = highlightLines('go', text);
  assert.deepEqual(drawn.map((l) => l.map((t) => t.text).join('')), text.split('\n'));
  assert.deepEqual(drawn[0], [{ text: 'package', cls: 'tok-keyword' }, { text: ' ' }, { text: 'x', cls: 'tok-variableName tok-definition', ident: true }]);
  assert.equal(highlight('gomod', 'module x'), undefined);
  // Lines with no runs, and more lines than were coloured, are plain.
  assert.deepEqual(tokenLines(['a', 'b'], { classes: [], lines: [[]] }), [[{ text: 'a' }], [{ text: 'b' }]]);
});

test('the rows of a range of lines keep the removed lines among them, and none past either end', () => {
  // Line 3 rewritten, line 6 removed: as rows, 1 2 -3 +3 4 5 -6 7 8.
  const rows = allRows(view({ oldText: 'a\nb\nc\nd\ne\nf\ng\nh\n', newText: 'a\nb\nC\nd\ne\ng\nh\n', added: [[3, 3]], removed: [[3, 3], [6, 6]] }));
  const shown = (start: number, end: number) => rowsBetween(rows, start, end).map((r) => (r.type === 'remove' ? `-${r.oldLine}` : `${r.newLine}`));
  assert.deepEqual(shown(3, 5), ['-3', '3', '4', '5', '-6']);
  // A line removed between two ranges is in both: it touches each.
  assert.deepEqual(shown(6, 7), ['-6', '6', '7']);
  assert.deepEqual(shown(1, 2), ['1', '2', '-3']);
});
