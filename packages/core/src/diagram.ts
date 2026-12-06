// Mermaid diagrams, drawn by pele (pele.run) as SVG for the page (decision 0019). pele draws with no
// page to measure in: it measures text with a table of its own, which is Arial's widths, so the page
// draws a diagram in Arial or a font with its widths. The options are ours, never the diagram's: no
// image and no link is drawn, so the SVG is only shapes and text, and its colours are pele's
// variables, which the page sets from its theme.
import { parseMarkdown } from '@tanstack/markdown/parser';
import { PeleError, render } from 'pele';
import type { Diagram } from '@raven/protocol';

/** A diagram as drawn, with what a check says of it. */
type Drawing = { svg: string; kind: string; width: number; height: number } | { error: string };

/** The diagrams drawn, by their source: the same few are asked for again by every page that shows them. */
const drawn = new Map<string, Drawing>();
const KEEP = 200;

function drawing(source: string): Drawing {
  const known = drawn.get(source);
  if (known) return known;
  let out: Drawing;
  try {
    const r = render(source, { images: false, links: false, fontFamily: 'Arial' });
    out = { svg: r.svg, kind: r.type, width: Math.round(r.width), height: Math.round(r.height) };
  } catch (e) {
    out = { error: e instanceof PeleError ? e.message : 'This diagram could not be drawn.' };
  }
  drawn.set(source, out);
  for (const k of drawn.keys()) if (drawn.size > KEEP) drawn.delete(k);
  return out;
}

/** A diagram for the page: its SVG, or why it was not drawn. */
export function drawDiagram(source: string): Diagram {
  const d = drawing(source);
  return 'svg' in d ? { svg: d.svg } : { error: d.error };
}

/** Whether a diagram draws, without the drawing: its kind and size in pixels, or why it does not. */
export function checkDiagram(source: string): { kind: string; width: number; height: number } | { error: string } {
  const d = drawing(source);
  return 'svg' in d ? { kind: d.kind, width: d.width, height: d.height } : { error: d.error };
}

/** Why the diagrams in Markdown cannot all be drawn, naming each that cannot; nothing when they all can. */
export function diagramErrors(markdown: string, what: string): string | undefined {
  const bad = diagramsIn(markdown).flatMap((source, i) => {
    const d = drawing(source);
    return 'error' in d ? [`Diagram ${i + 1} of ${what} could not be drawn: ${d.error}`] : [];
  });
  return bad.length ? bad.join('\n\n') : undefined;
}

/**
 * The source of every `mermaid` code block in Markdown, as the page will ask for it: found with the
 * parser the page draws Markdown with, so the two never disagree on where a block starts or ends.
 */
export function diagramsIn(markdown: string): string[] {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; lang?: string; value?: unknown };
    if (n.type === 'code' && n.lang === 'mermaid' && typeof n.value === 'string') out.push(n.value);
    // Blocks hold blocks under more than one name (children, a list's items): every list is looked in.
    for (const value of Object.values(n)) if (Array.isArray(value)) value.forEach(walk);
  };
  walk(parseMarkdown(markdown));
  return out;
}
