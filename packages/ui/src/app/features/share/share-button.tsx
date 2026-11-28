// The header's button that hands the review to somebody as one file: Share in a review, and Save a
// copy in a copy of one, to send back with the reader's comments.
import { Button } from '../../components/button.tsx';
import { useReviewContext } from '../../data/context.ts';
import { useShare } from './share.ts';

export function ShareButton() {
  const { client } = useReviewContext();
  const share = useShare();
  if (!share) return null;
  const live = !client.shared;
  return (
    <Button
      onClick={share}
      title={live ? 'Save this review as one file to hand to somebody: the change, your comments and your lines of inquiry' : 'Save a copy of this file with your comments in it, to send back'}
    >
      {live ? 'Share' : 'Save a copy'}
    </Button>
  );
}
