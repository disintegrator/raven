import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagramsIn, drawDiagram } from '../src/diagram.ts';

test('a diagram of any kind is drawn as an SVG of shapes and text, with no image and no link', () => {
  for (const source of ['graph LR\n  A --> B', 'pie\n  "a": 1\n  "b": 2', 'gantt\n  dateFormat YYYY-MM-DD\n  section S\n  T :2026-01-01, 3d']) {
    const d = drawDiagram(source);
    assert.ok('svg' in d && d.svg.startsWith('<svg'), source);
  }
  const d = drawDiagram('graph LR\n  A["<img src=x onerror=alert(1)>"] --> B\n  click B "https://example.com"\n  C["![x](https://example.com/x.png)"]');
  assert.ok('svg' in d);
  assert.doesNotMatch(d.svg, /<img|<image|<a\b|onerror|href/);
});

test('a diagram that is not drawn says why: where it does not parse, or that it is too long', () => {
  const broken = drawDiagram('graph TD\n  A-->');
  assert.ok('error' in broken);
  assert.match(broken.error, /^Parse error on line 2:\n {2}A-->\n-+\^\nExpecting/);
  const long = drawDiagram(`graph TD\n${'  A-->B\n'.repeat(8000)}`);
  assert.ok('error' in long);
});

test('the diagrams in Markdown are found where the page finds them: in quotes and lists, and only those marked mermaid', () => {
  const md = 'Text\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n> ```mermaid\n> pie\n> ```\n\n- item\n\n  ~~~mermaid\n  sequenceDiagram\n  ~~~\n\n```go\nfunc f() {}\n```\n\n    indented, not marked\n';
  assert.deepEqual(diagramsIn(md), ['graph TD\n  A-->B', 'pie', 'sequenceDiagram']);
});
