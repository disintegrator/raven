// A comment, under the line it is on: whose it is and how it stands, and what it says. One not sent
// yet can be taken away. Somebody else's is marked at its edge; one that was sent is faded.
import * as stylex from '@stylexjs/stylex';
import type { Comment } from '@raven/protocol';
import { commentLabel, isTheirs, removeCommentLabel } from '../../../model/answer.ts';
import { Button } from '../../components/button.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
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

/** The box a comment, or a comment being written, stands in under its line. */
export const box = stylex.create({
  under: {
    marginBlock: '4px 6px',
    marginInlineStart: `calc(104px + ${lane.width})`,
    maxWidth: 'min(74ch, calc(100% - 120px))',
    paddingBlock: 7,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    backgroundColor: color.surface1,
    fontFamily: font.ui,
    fontSize: 13,
    lineHeight: 1.45,
    whiteSpace: 'normal',
  },
  oneSide: { marginInlineStart: `calc(72px + ${lane.width})` },
});

const styles = stylex.create({
  sent: { opacity: 0.7 },
  theirs: { boxShadow: `inset 2px 0 0 ${color.accentText}` },
  head: {
    display: 'flex',
    gap: 8,
    marginBottom: 2,
    color: color.textMuted,
    fontSize: 12,
    fontWeight: 600,
  },
  grow: { flexGrow: 1 },
});
