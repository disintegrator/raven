// The comments of the review, those not sent first: where each is, whose it is and how it stands,
// the code it was written against, and what it says. One not sent yet can be taken away.
import * as stylex from '@stylexjs/stylex';
import { commentOrder, commentPlace, isTheirs, removeCommentLabel, writerOf } from '../../../model/answer.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { useRemoveComment } from './write.ts';

export function CommentList() {
  const { client } = useReviewContext();
  const { review } = useChange();
  const live = !client.shared;
  const remove = useRemoveComment();

  if (!review.comments.length) return <p {...stylex.props(styles.spaced)}>No comments yet. Hover a line and press the + beside its number.</p>;
  return (
    <ul aria-label="Comments" {...stylex.props(styles.list)}>
      {commentOrder(review.comments).map((c) => {
        const theirs = isTheirs(c, live, review.me);
        return (
          <li key={c.id} data-comment={c.id} {...stylex.props(styles.comment)}>
            <div {...stylex.props(styles.where)}>
              <span>
                {commentPlace(c)}
                {c.anchor.side === 'old' ? ' (removed code)' : ''}
              </span>
              {theirs ? <Tag>{writerOf(c)}</Tag> : null}
              {!live ? theirs ? null : <Tag tone="good">yours</Tag> : c.sent ? <Tag>sent</Tag> : <Tag tone="warn">not sent</Tag>}
              {c.sent ? null : (
                <Button look="link" aria-label={removeCommentLabel(c)} onClick={() => remove.mutateAsync(c.id)} style={styles.remove}>
                  Remove
                </Button>
              )}
            </div>
            {c.quote ? <pre {...stylex.props(styles.quote)}>{c.quote}</pre> : null}
            <div>{c.body}</div>
          </li>
        );
      })}
    </ul>
  );
}

const styles = stylex.create({
  spaced: { maxWidth: '78ch', marginTop: 8, lineHeight: 1.55 },
  list: { marginTop: 8 },
  comment: {
    marginBottom: 8,
    paddingBlock: 8,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: panel.radius,
  },
  where: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    color: color.textMuted,
    fontFamily: font.mono,
    fontSize: font.label,
  },
  remove: { marginInlineStart: 'auto', fontFamily: font.ui, fontSize: font.small },
  quote: {
    marginBlock: 4,
    color: color.textMuted,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    whiteSpace: 'pre-wrap',
  },
});
