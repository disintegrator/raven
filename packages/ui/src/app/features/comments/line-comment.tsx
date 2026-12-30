// A comment, under the line it is on: whose it is and how it stands, and what it says. One not sent
// yet can be taken away. Somebody else's is marked at its edge; one that was sent is faded.
import * as stylex from '@stylexjs/stylex';
import type { Comment } from '@raven/protocol';
import { commentLabel, isTheirs, removeCommentLabel } from '../../../model/answer.ts';
import { Button } from '../../components/button.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { pane } from '../canvas/pane.stylex.ts';
import { lane } from '../code/lane.stylex.ts';
import { useRemoveComment } from './write.ts';

export interface LineCommentProps {
  comment: Comment;
  /** Under a line with one column of numbers: a new or deleted file. */
  oneSide: boolean;
}

export function LineComment({ comment: c, oneSide }: LineCommentProps) {
  const { client } = useReviewContext();
  const { review } = useChange();
  const remove = useRemoveComment();
  const live = !client.shared;
  const theirs = isTheirs(c, live, review.me);
  return (
    <div
      data-line-comment={c.id}
      data-sent={c.sent ? '' : undefined}
      data-theirs={theirs ? '' : undefined}
      {...stylex.props(box.under, oneSide && box.oneSide, c.sent && styles.sent, theirs && styles.theirs)}
    >
      <div {...stylex.props(styles.head)}>
        <span data-comment-label="">{commentLabel(c, live, review.me)}</span>
        <span {...stylex.props(styles.grow)} />
        {c.sent ? null : (
          <Button look="link" aria-label={removeCommentLabel(c)} onClick={() => remove.mutateAsync(c.id)}>
            Remove
          </Button>
        )}
      </div>
      <div data-comment-body="">{c.body}</div>
    </div>
  );
}

// In a narrow app the code is wider than its pane: what stands under a line begins at the pane's edge
// and is no wider than the pane (less its borders and scrollbar), so that all of it is in reach.
const NARROW = '@container (max-width: 600px)';

/** The box a comment, or a comment being written, stands in under its line. */
export const box = stylex.create({
  under: {
    marginBlock: '4px 6px',
    marginInlineStart: { default: `calc(20px + 7 * ${font.codeSize} + ${lane.width})`, [NARROW]: 8 },
    maxWidth: { default: `min(74ch, calc(100% - 36px - 7 * ${font.codeSize}))`, [NARROW]: `calc(${pane.width} - 34px)` },
    paddingBlock: 7,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: panel.radius,
    backgroundColor: color.surface1,
    fontFamily: font.ui,
    fontSize: font.size,
    lineHeight: 1.45,
    whiteSpace: 'normal',
  },
  oneSide: { marginInlineStart: { default: `calc(24px + 4 * ${font.codeSize} + ${lane.width})`, [NARROW]: 8 } },
});

const styles = stylex.create({
  sent: { opacity: 0.7 },
  theirs: { boxShadow: `inset 2px 0 0 ${color.accentText}` },
  head: {
    display: 'flex',
    gap: 8,
    marginBottom: 2,
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
  },
  grow: { flexGrow: 1 },
});
