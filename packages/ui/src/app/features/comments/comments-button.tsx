// The header's way to the comments, with how many wait: not sent yet in a review, the reader's own in
// a copy of one.
import { Button } from '../../components/button.tsx';
import { Count } from '../../components/count.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { useOpenComments } from './open.ts';

export function CommentsButton() {
  const { client } = useReviewContext();
  const { review } = useChange();
  const openComments = useOpenComments();
  const unsent = review.comments.filter((c) => !c.sent).length;
  return (
    <Button onClick={openComments}>
      Comments
      <Count value={unsent} title={client.shared ? 'Comments of your own' : 'Comments not sent yet'} />
    </Button>
  );
}
