// Markdown written by somebody else (a pull request's description, the summary an agent opens a line
// of inquiry with), drawn by TanStack Markdown in the review's own look. Raw HTML is left as text,
// links open in a tab of their own, and images are links to them: the page fetches nothing for it. A
// `mermaid` code block is a diagram the engine draws (diagram.tsx).
import * as stylex from '@stylexjs/stylex';
import { Markdown as Drawn, type MarkdownComponents } from '@tanstack/markdown/react';
import { isValidElement, type ComponentProps, type ReactNode } from 'react';
import { color, font } from '../theme/tokens.stylex.ts';
import { Diagram } from './diagram.tsx';

export function Markdown({ source, style }: { source: string; style?: stylex.StyleXStyles }) {
  return (
    <div {...stylex.props(md.root, style)}>
      <Drawn components={ELEMENTS}>{source}</Drawn>
    </div>
  );
}

/** A link out of the review: it opens in a tab of its own, and the page it opens knows nothing of this one. */
export function Outside({ href, children, style }: { href?: string | undefined; children: ReactNode; style?: stylex.StyleXStyles }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...stylex.props(md.link, style)}>
      {children}
    </a>
  );
}

// Each element in the review's own look, since nothing is styled from outside a part. Headings are
// kept small: what is drawn sits under a pane's or a section's own heading.
const ELEMENTS: MarkdownComponents = {
  a: ({ href, children }: ComponentProps<'a'>) => <Outside href={href}>{children}</Outside>,
  img: ({ src, alt }: ComponentProps<'img'>) => <Outside href={typeof src === 'string' ? src : undefined}>{alt || 'An image'}</Outside>,
  p: ({ children }: ComponentProps<'p'>) => <p {...stylex.props(md.block)}>{children}</p>,
  h1: ({ children }: ComponentProps<'h1'>) => <h4 {...stylex.props(md.block, md.heading, md.big)}>{children}</h4>,
  h2: ({ children }: ComponentProps<'h2'>) => <h4 {...stylex.props(md.block, md.heading, md.big)}>{children}</h4>,
  h3: ({ children }: ComponentProps<'h3'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h4: ({ children }: ComponentProps<'h4'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h5: ({ children }: ComponentProps<'h5'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h6: ({ children }: ComponentProps<'h6'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  ul: ({ children }: ComponentProps<'ul'>) => <ul {...stylex.props(md.block, md.list, md.bullets)}>{children}</ul>,
  ol: ({ children, start }: ComponentProps<'ol'>) => (
    <ol start={start} {...stylex.props(md.block, md.list, md.numbers)}>
      {children}
    </ol>
  ),
  blockquote: ({ children }: ComponentProps<'blockquote'>) => <blockquote {...stylex.props(md.block, md.quote)}>{children}</blockquote>,
  // A code block's text, without the look of `code` in a sentence. A `mermaid` block is a diagram.
  pre: ({ children }: ComponentProps<'pre'>) => {
    const code = isValidElement<{ children?: ReactNode; className?: string }>(children) ? children.props : undefined;
    if (code?.className === 'language-mermaid' && typeof code.children === 'string') return <Diagram source={code.children} style={md.block} />;
    return <pre {...stylex.props(md.block, md.pre)}>{code ? code.children : children}</pre>;
  },
  strong: ({ children }: ComponentProps<'strong'>) => <strong {...stylex.props(md.strong)}>{children}</strong>,
  em: ({ children }: ComponentProps<'em'>) => <em {...stylex.props(md.em)}>{children}</em>,
  code: ({ children }: ComponentProps<'code'>) => <code {...stylex.props(md.code)}>{children}</code>,
  hr: () => <hr {...stylex.props(md.rule)} />,
  table: ({ children }: ComponentProps<'table'>) => <table {...stylex.props(md.block, md.table)}>{children}</table>,
  th: ({ children }: ComponentProps<'th'>) => <th {...stylex.props(md.cell, md.th)}>{children}</th>,
  td: ({ children }: ComponentProps<'td'>) => <td {...stylex.props(md.cell)}>{children}</td>,
};

const md = stylex.create({
  // As wide as the panel it is in. A long word breaks only when nothing else fits it ('break-word',
  // not 'anywhere'), so a table's columns are never squeezed narrower than their words.
  root: { lineHeight: 1.5, overflowWrap: 'break-word' },
  link: { color: color.accentText, textDecorationLine: 'underline', textUnderlineOffset: 2 },
  block: { marginBlock: '0 8px' },
  heading: { marginBlockStart: 14, color: color.text, fontSize: font.size, fontWeight: 700 },
  big: { fontSize: `calc(${font.size} + 1.5px)` },
  list: { paddingInlineStart: 22 },
  bullets: { listStyleType: 'disc' },
  numbers: { listStyleType: 'decimal' },
  quote: { paddingInlineStart: 10, borderLeftWidth: 3, borderLeftStyle: 'solid', borderLeftColor: color.lineStrong, color: color.textMuted },
  pre: {
    overflow: 'auto',
    paddingBlock: 6,
    paddingInline: 10,
    backgroundColor: color.surface1,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
    whiteSpace: 'pre',
  },
  code: { paddingInline: 3, backgroundColor: color.surface2, fontFamily: font.mono, fontSize: '0.92em' },
  rule: { marginBlock: 10, borderWidth: 0, borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: color.line },
  // A table wider than the text scrolls across on its own, rather than widening what holds it.
  table: { display: 'block', maxWidth: '100%', overflowX: 'auto', borderCollapse: 'collapse' },
  cell: { paddingBlock: 3, paddingInline: 8, borderWidth: 1, borderStyle: 'solid', borderColor: color.line, textAlign: 'start' },
  th: { fontWeight: 700 },
  strong: { fontWeight: 700 },
  em: { fontStyle: 'italic' },
});
