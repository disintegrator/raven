// The lines of inquiry written out for the review, at the top of the outline: each one's question
// and how many stops it has, to walk it by. The one being walked says who began it, what it adds up
// to, and lists its stops, each to walk to. It explains, and asks nothing of anybody.
import * as stylex from '@stylexjs/stylex';
import { begunInWords, stopsInWords } from '../../../model/notes.ts';
import { fileName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { Prose } from '../notes/note-card.tsx';
import { useInquiries, useRemoveNote, useWalked } from '../notes/notes.ts';
import { useWalk } from '../notes/walk.tsx';

export function Inquiries() {
  const { client } = useReviewContext();
  const inquiries = useInquiries();
  const walked = useWalked();
  const walk = useWalk();
  const remove = useRemoveNote();
  if (!inquiries.length) return null;
  return (
    <section aria-label="Lines of inquiry" data-inquiries="">
      <div {...stylex.props(styles.group)}>
        <span>Lines of inquiry</span>
        <span {...stylex.props(styles.tally)}>{inquiries.length}</span>
      </div>
      <ul>
        {inquiries.map((q) => {
          const open = walked?.id === q.id;
          const stops = stopsInWords(q.stops.length);
          return (
            <li key={q.id}>
              <Button
                look="link"
                data-inquiry={q.id}
                title={`Walk it: its ${stops} open as a line of panes`}
                aria-label={`${q.title}, ${stops}`}
                aria-current={open ? 'true' : undefined}
                onClick={() => walk(q)}
                style={[styles.inquiry, open && styles.open]}
              >
                <span {...stylex.props(styles.clip)}>{q.title}</span>
                <span {...stylex.props(styles.small)}>{stops}</span>
              </Button>
              {open ? (
                <div data-walked="" {...stylex.props(styles.body)}>
                  <div {...stylex.props(styles.muted)}>{begunInWords(q)}</div>
                  {q.summary ? <Prose text={q.summary} /> : null}
                  <ol {...stylex.props(styles.stops)}>
                    {q.stops.map((stop, i) => (
                      <li key={stop.id}>
                        <Button look="link" title={stop.body} data-stale={stop.stale ? '' : undefined} onClick={() => walk(q, i)} style={stop.stale && styles.stale}>
                          {`${fileName(stop.path)}${stop.line ? `:${stop.line}` : ''}`}
                        </Button>
                      </li>
                    ))}
                  </ol>
                  {/* A copy of a review shows the inquiries it came with: nobody can take them away there. */}
                  {client.shared ? null : (
                    <Button look="link" onClick={() => remove.mutateAsync({ inquiry: q.id })}>
                      Remove it from this review
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const styles = stylex.create({
  group: {
    display: 'flex',
    gap: 6,
    paddingBlock: '9px 2px',
    paddingInline: 8,
    color: color.textFaint,
    fontFamily: font.mono,
    fontSize: 11.5,
    whiteSpace: 'nowrap',
  },
  tally: { marginLeft: 'auto', fontFamily: font.ui },
  inquiry: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 8,
    width: '100%',
    paddingBlock: 3,
    paddingInline: 8,
    borderRadius: 6,
    color: color.text,
    textDecorationLine: 'none',
    textAlign: 'start',
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
    boxShadow: `inset 2px 0 0 ${color.note}, inset 8px 0 10px -8px ${color.noteGlow}`,
    outlineOffset: -2,
  },
  open: { backgroundColor: color.surface2 },
  clip: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  small: { flexShrink: 0, color: color.textMuted, fontFamily: font.mono, fontSize: 11 },
  body: {
    display: 'grid',
    justifyItems: 'start',
    gap: 5,
    marginBlock: '2px 6px',
    marginInlineStart: 10,
    paddingBlock: '2px 4px',
    paddingInline: 8,
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: color.lineStrong,
    fontSize: 12.5,
    lineHeight: 1.45,
  },
  muted: { color: color.textMuted, fontFamily: font.mono, fontSize: 11 },
  stops: {
    margin: 0,
    paddingInlineStart: 20,
    listStyleType: 'decimal',
    fontFamily: font.mono,
    fontSize: 11.5,
  },
  stale: { color: color.warn },
});
