// Marking units of the change as viewed, or not. The host answers with the review as it now
// stands, which takes the place of the one the app holds.
import { useMutation } from '@tanstack/react-query';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { reviewQuery } from '../../data/queries.ts';

export function useMarkViewed() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  return useMutation({
    mutationFn: ({ keys, viewed }: { keys: string[]; viewed: boolean }) => client.call('review.mark', { changeSetId: change.id, keys, viewed }),
    onSuccess: (state) => queryClient.setQueryData(reviewQuery(client, change.id).queryKey, state),
  });
}
