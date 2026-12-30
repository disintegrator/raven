// The panel a line of inquiry opens with, the root of a tree of its own (decision 0018): its
// question, who began it, its summary in Markdown, and its stops, each to walk to. It is found by the inquiry's id as the notes now stand,
// so an inquiry written again shows as it was written last. It explains, and asks nothing of anybody.
import * as stylex from '@stylexjs/stylex';
import type { PaneTarget } from '@raven/protocol';
import { panelRootId } from '../../../model/canvas.ts';
import { begunInWords, noteWhere, stopsInWords } from '../../../model/notes.ts';
import { Button } from '../../components/button.tsx';
import { Markdown } from '../../components/markdown.tsx';
import { useReviewContext } from '../../data/context.ts';
import { useGoToFile } from '../canvas/use-canvas.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { Prose } from '../notes/note-card.tsx';
import { useInquiries, useRemoveNote } from '../notes/notes.ts';
import { useWalk } from '../notes/walk.tsx';
import { Followups, GoneThread } from '../threads/thread.tsx';
import { useGoneThreads } from '../threads/threads.ts';
import { Notice } from './notice.tsx';

type Opening = Extract<PaneTarget, { kind: 'inquiry' }>;

export function InquiryBody({ target }: { target: Opening }) {
  const { client, canvas } = useReviewContext();
  const go = useGoToFile();
  const inquiry = useInquiries().find((q) => q.id === target.id);
  const walk = useWalk();
  const remove = useRemoveNote();
  const gone = useGoneThreads(target.id);
  if (!inquiry) return <Notice>{`"${target.title}" is no longer in this review.`}</Notice>;
  const first = inquiry.stops[0];
  return (
    <article data-opening={inquiry.id} aria-label={inquiry.title} {...stylex.props(styles.panel)}>
      <h2 {...stylex.props(styles.title)}>{inquiry.title}</h2>
      <div {...stylex.props(styles.begun)}>{begunInWords(inquiry)}</div>
      {inquiry.summary ? (
        <div data-summary="">
          <Markdown source={inquiry.summary} />
        </div>
      ) : null}
      <Followups on={{ inquiry: inquiry.id }} about={`the summary of "${inquiry.title}"`} style={styles.followups} />
      {gone.length ? (
        <section aria-label="Follow-ups on notes no longer here" {...stylex.props(styles.goneList)}>
          {gone.map((t) => (
            <GoneThread key={t.id} thread={t} />
          ))}
        </section>
      ) : null}
      <section aria-label="Its stops">
        <div {...stylex.props(styles.group)}>
          <span>{inquiry.numbered ? 'Walk it in this order' : 'Where it goes'}</span>
          <span>{stopsInWords(inquiry.stops.length)}</span>
        </div>
        <ol {...stylex.props(styles.stops)}>
          {inquiry.stops.map((stop, i) => (
            <li key={stop.id} {...stylex.props(styles.stop)}>
              <Button look="link" data-stop={i + 1} data-stale={stop.stale ? '' : undefined} onClick={() => walk(inquiry, i)} style={[styles.where, stop.stale && styles.stale]}>
                {`${stop.path}${stop.line === undefined ? '' : `, ${noteWhere(stop)}`}`}
              </Button>
              <Prose text={stop.body.split(/\n\s*\n/)[0]!} style={styles.gist} />
            </li>
          ))}
        </ol>
      </section>
      <div {...stylex.props(styles.foot)}>
        {first ? (
          <Button data-begin="" onClick={() => walk(inquiry, 0)}>
            {inquiry.numbered ? 'Go to stop 1' : 'Go to the first stop'}
          </Button>
        ) : null}
        {/* A copy of a review shows the inquiries it came with: nobody can take them away there. */}
        {client.shared ? null : (
          <Button
            look="link"
            onClick={async () => {
              await remove.mutateAsync({ inquiry: inquiry.id });
              // Its tree goes with it, and your place moves on to another.
              const tree = panelRootId(target);
              if (canvas.view().roots.some((r) => r.id === tree)) go(canvas.closeTree(tree).place);
            }}
          >
            Remove it from this review
          </Button>
        )}
      </div>
    </article>
  );
}

const styles = stylex.create({
  panel: {
    display: 'grid',
    // The column is the panel's width, whatever is in it: text wraps, and a code block or a table scrolls across.
    gridTemplateColumns: 'minmax(0, 1fr)',
    alignContent: 'start',
    gap: 12,
    // The pane's own border, in the notes' colour, marks it (pane-frame.tsx): the text sits on the pane.
    paddingBlock: '18px 20px',
    paddingInline: `calc(${panel.inset} + 4px)`,
    fontSize: `calc(${font.size} + 0.5px)`,
  },
  title: { margin: 0, color: color.note, fontSize: `calc(${font.size} + 5px)`, fontWeight: 650, lineHeight: 1.3, overflowWrap: 'anywhere' },
  begun: { color: color.textMuted, fontFamily: font.mono, fontSize: font.label },
  group: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: 8,
    paddingBlockEnd: 4,
    marginBlockEnd: 6,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.line,
    color: color.textFaint,
    fontFamily: font.mono,
    fontSize: font.label,
  },
  stops: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, margin: 0, paddingInlineStart: 24, listStyleType: 'decimal' },
  stop: { color: color.textMuted, fontFamily: font.mono, fontSize: font.label },
  // A path is long: it wraps anywhere, as a button would not, rather than reach past the panel.
  where: { maxWidth: '100%', fontFamily: font.mono, fontSize: font.codeSize, textAlign: 'start', whiteSpace: 'normal', overflowWrap: 'anywhere' },
  stale: { color: color.warn },
  gist: { marginBlockStart: 2, color: color.textMuted, fontFamily: font.ui, fontSize: `calc(${font.small} + 0.5px)`, lineHeight: 1.45 },
  foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', rowGap: 8, columnGap: 14, marginBlockStart: 4 },
  followups: { marginBlockStart: 0 },
  goneList: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 },
});
