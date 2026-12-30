// The lines of inquiry written out for the review, at the top of the outline: each one's question and
// how many stops it has, one line each, to walk it by. What each says (who began it, its summary, its
// stops) is in the panel it opens with on the canvas (trips/inquiry-body.tsx), not here: the outline
// stays a list. It explains, and asks nothing of anybody.
import * as stylex from '@stylexjs/stylex';
import { stopsInWords } from '../../../model/notes.ts';
import { Button } from '../../components/button.tsx';
import { color, font } from '../../theme/tokens.stylex.ts';
import { useInquiries, useWalked } from '../notes/notes.ts';
import { useWalk } from '../notes/walk.tsx';

export function Inquiries() {
  const inquiries = useInquiries();
  const walked = useWalked();
  const walk = useWalk();
  if (!inquiries.length) return null;
  return (
    <section aria-label="Lines of inquiry" data-inquiries="">
      <div {...stylex.props(styles.group)}>
        <span>Lines of inquiry</span>
        <span {...stylex.props(styles.tally)}>{inquiries.length}</span>
      </div>
      <ul>
        {inquiries.map((q) => {
          const stops = stopsInWords(q.stops.length);
          return (
            <li key={q.id}>
              <Button
                look="link"
                data-inquiry={q.id}
                title={`${q.title}. Walk it: it opens with a panel of what it adds up to, then its ${stops}`}
                aria-label={`${q.title}, ${stops}`}
                aria-current={walked?.id === q.id ? 'true' : undefined}
                onClick={() => walk(q)}
                style={[styles.inquiry, walked?.id === q.id && styles.open]}
              >
                <span {...stylex.props(styles.clip)}>{q.title}</span>
                <span {...stylex.props(styles.small)}>{stops}</span>
              </Button>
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
    fontSize: font.label,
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
    // Square, over the link look's rounding: the neon stripe on its left runs straight.
    borderRadius: 0,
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
  small: { flexShrink: 0, color: color.textMuted, fontFamily: font.mono, fontSize: font.tiny },
});
