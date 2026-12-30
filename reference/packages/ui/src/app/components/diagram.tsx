// A Mermaid diagram in Markdown somebody else wrote, as the engine drew it with pele (decision 0019):
// an SVG of shapes and text only. Until it comes, and when it could not be drawn, the block shows as
// its source; when it could not, with why. Its colours are the review's, given as pele's variables
// here, so one drawing suits every theme. pele measured its text with Arial's widths, so it is drawn
// in Arial or a font with its widths (Liberation Sans), or a label would overrun its box.
import * as stylex from '@stylexjs/stylex';
import { useQuery } from '@tanstack/react-query';
import { useChange } from '../data/change.ts';
import { useReviewContext } from '../data/context.ts';
import { diagramQuery } from '../data/queries.ts';
import { color, font } from '../theme/tokens.stylex.ts';

const FONT = "Arial, Helvetica, 'Liberation Sans', sans-serif";

export function Diagram({ source, style }: { source: string; style?: stylex.StyleXStyles }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const { data, error } = useQuery(diagramQuery(client, change.id, source));
  if (data && 'svg' in data) return <div role="img" aria-label="Diagram" data-diagram="" dangerouslySetInnerHTML={{ __html: data.svg }} {...stylex.props(styles.diagram, style)} />;
  const why = data ? data.error : error ? error.message : undefined;
  return (
    <div data-diagram-source={why === undefined ? 'drawing' : 'failed'} {...stylex.props(style)}>
      {why !== undefined ? <p {...stylex.props(styles.error)}>{why}</p> : null}
      <pre {...stylex.props(styles.source)}>{source}</pre>
    </div>
  );
}

const styles = stylex.create({
  diagram: {
    overflowX: 'auto',
    paddingBlock: 8,
    '--pele-bg': color.surface0,
    '--pele-fg': color.text,
    '--pele-fg-on-light': '#1f1f1f',
    '--pele-fg-on-dark': '#fafafa',
    '--pele-muted': color.textMuted,
    '--pele-line': color.lineStrong,
    '--pele-surface': color.surface2,
    '--pele-surface-alt': color.surface3,
    '--pele-border': color.lineStrong,
    '--pele-accent': color.accentText,
    '--pele-critical': color.bad,
    '--pele-error': color.bad,
    '--pele-font': FONT,
    '--pele-font-mono': font.mono,
  },
  // A parse error points at where it went wrong, under the line it quotes: so its lines are kept.
  error: { marginBlock: '0 4px', color: color.bad, fontFamily: font.mono, fontSize: font.codeSize, whiteSpace: 'pre-wrap' },
  source: {
    overflow: 'auto',
    paddingBlock: 6,
    paddingInline: 10,
    backgroundColor: color.surface1,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
    whiteSpace: 'pre',
  },
});
