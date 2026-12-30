// A note, where it is drawn: under the last of the lines it is about, or above the code of a file
// when it is about the whole file. Its line of inquiry and which stop of it this is, who wrote it,
// whether the code has changed since, its words, and the way to the stops either side of it. On a
// line of inquiry written as steps (`numbered`), its number stands beside it, large, so that whoever
// walks it keeps their place.
//
// A note is plain text with `code` in backticks, set as text (decision 0014, point 13): what an
// agent wrote never reaches the page as markup.
import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';
import { noteAuthor, noteHeading, prose, staleInWords, type NoteAt } from '../../../model/notes.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { pane } from '../canvas/pane.stylex.ts';
import { lane } from '../code/lane.stylex.ts';
import { Followups } from '../threads/thread.tsx';
import { useRemoveNote } from './notes.ts';
import { useWalk } from './walk.tsx';

/** Where a note stands: under a line of code with two columns of numbers or one, or above a file's code. */
export type NotePlace = 'line' | 'oneSide' | 'file';

export interface NoteCardProps {
  note: NoteAt;
  place: NotePlace;
  style?: StyleXStyles;
}

export function NoteCard({ note, place, style }: NoteCardProps) {
  const { client } = useReviewContext();
  const remove = useRemoveNote();
  const walk = useWalk();
  const { inquiry, stop, index } = note;
  const heading = noteHeading(note);
  const many = inquiry.stops.length > 1;
  const numbered = inquiry.numbered === true;
  return (
    <div data-note={stop.id} data-stale={stop.stale ? '' : undefined} {...stylex.props(styles.note, numbered && styles.numbered, places[place], style)}>
      {numbered ? (
        <div data-note-step={index + 1} aria-hidden="true" {...stylex.props(styles.step)}>
          <span {...stylex.props(styles.stepNumber)}>{index + 1}</span>
          <span {...stylex.props(styles.stepOf)}>/ {inquiry.stops.length}</span>
        </div>
      ) : null}
      <div {...stylex.props(styles.main)}>
        <div {...stylex.props(styles.head)}>
          <Tag tone="note">explained</Tag>
          <span {...stylex.props(styles.grow)} />
          <span data-note-author="" {...stylex.props(styles.muted)}>
            {noteAuthor(note)}
          </span>
          {/* A copy of a review shows the notes it came with: nobody can take them away there. */}
          {client.shared ? null : (
            <Button look="link" title="Remove this note" aria-label={`Remove this note: ${heading}`} onClick={() => remove.mutateAsync({ inquiry: inquiry.id, stop: stop.id })}>
              Remove
            </Button>
          )}
        </div>
        <div data-note-heading="" {...stylex.props(styles.heading)}>
          {heading}
        </div>
        {stop.stale ? <div {...stylex.props(styles.stale)}>{staleInWords(stop)}</div> : null}
        <Prose text={stop.body} style={stop.stale ? styles.staleBody : undefined} />
        {many ? (
          <div {...stylex.props(styles.foot)}>
            {index > 0 ? (
              <Button look="link" aria-label={`Previous stop, ${index} of ${inquiry.stops.length} of ${inquiry.title}`} onClick={() => walk(inquiry, index - 1)}>
                Previous stop
              </Button>
            ) : (
              <Button look="link" aria-label={`Back to the start of ${inquiry.title}`} onClick={() => walk(inquiry)}>
                Back to the start
              </Button>
            )}
            {index < inquiry.stops.length - 1 ? (
              <Button look="link" aria-label={`Next stop, ${index + 2} of ${inquiry.stops.length} of ${inquiry.title}`} onClick={() => walk(inquiry, index + 1)}>
                Next stop
              </Button>
            ) : null}
          </div>
        ) : null}
        <Followups on={{ inquiry: inquiry.id, stop: stop.id }} about={`the note "${heading}"`} />
      </div>
    </div>
  );
}

/** Text with `names` from the code set as code, a paragraph for each block of it. */
export function Prose({ text, style }: { text: string; style?: StyleXStyles }) {
  return (
    <div data-prose="" {...stylex.props(style)}>
      {prose(text).map((pieces, i) => (
        <p key={i} {...stylex.props(i > 0 && styles.next)}>
          {pieces.map((piece, j) =>
            piece.code ? (
              <code key={j} {...stylex.props(styles.code)}>
                {piece.text}
              </code>
            ) : (
              piece.text
            ),
          )}
        </p>
      ))}
    </div>
  );
}

const styles = stylex.create({
  note: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    columnGap: 11,
    paddingBlock: 8,
    paddingInline: 11,
    color: color.text,
    backgroundColor: `color-mix(in srgb, ${color.note} 9%, ${color.surface0})`,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: `color-mix(in srgb, ${color.note} 55%, transparent)`,
    borderLeftWidth: 3,
    borderLeftColor: color.note,
    borderRadius: panel.radius,
    boxShadow: `0 0 18px -4px ${color.noteGlow}, inset 0 0 14px -8px ${color.noteGlow}`,
    fontFamily: font.ui,
    fontSize: font.size,
    lineHeight: 1.5,
    whiteSpace: 'normal',
  },
  numbered: { gridTemplateColumns: 'auto minmax(0, 1fr)' },
  main: { minWidth: 0 },
  step: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    alignSelf: 'start',
    minWidth: 38,
    paddingBlock: '3px 4px',
    paddingInline: 6,
    color: color.step,
    backgroundColor: `color-mix(in srgb, ${color.step} 9%, ${color.surface0})`,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.step,
    fontFamily: font.mono,
    lineHeight: 1,
    fontVariantNumeric: 'tabular-nums',
  },
  stepNumber: { fontSize: 22, fontWeight: 700 },
  stepOf: { marginTop: 3, fontSize: 10, opacity: 0.8 },
  head: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 3,
    color: color.textMuted,
    fontSize: font.small,
  },
  // Whole, however long: a line of its own, under who wrote it, wrapping as it must.
  heading: {
    marginBottom: 3,
    overflowWrap: 'anywhere',
    fontSize: `calc(${font.small} + 0.5px)`,
    color: color.note,
    fontWeight: 600,
  },
  grow: { flexGrow: 1 },
  muted: { flexShrink: 0, color: color.textMuted, whiteSpace: 'nowrap' },
  stale: { marginBottom: 3, color: color.warn, fontSize: font.small },
  staleBody: { opacity: 0.75 },
  next: { marginTop: 6 },
  code: {
    paddingInline: 3,
    backgroundColor: color.surface2,
    fontFamily: font.mono,
    fontSize: '0.92em',
  },
  foot: { display: 'flex', gap: 14, marginTop: 5, fontSize: font.small },
});

// In a narrow app the code is wider than its pane: what stands under a line begins at the pane's edge
// and is no wider than the pane (less its borders and scrollbar), so that all of it is in reach.
const NARROW = '@container (max-width: 600px)';

const places = stylex.create({
  line: { marginBlock: '4px 6px', marginInlineStart: { default: `calc(20px + 7 * ${font.codeSize} + ${lane.width})`, [NARROW]: 8 }, maxWidth: { default: `calc(100% - 36px - 7 * ${font.codeSize})`, [NARROW]: `calc(${pane.width} - 34px)` } },
  oneSide: { marginBlock: '4px 6px', marginInlineStart: { default: `calc(24px + 4 * ${font.codeSize} + ${lane.width})`, [NARROW]: 8 }, maxWidth: { default: `calc(100% - 36px - 7 * ${font.codeSize})`, [NARROW]: `calc(${pane.width} - 34px)` } },
  file: { marginBlock: 8, marginInline: 10 },
});
