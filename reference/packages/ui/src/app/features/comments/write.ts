// Writing a comment under a line, and taking one away. The host answers with the comment as it
// keeps it, which takes its place in the review the app holds; the comments not sent yet are read
// again when next shown, so the header's count and the comments sheet follow.
import { useMutation } from '@tanstack/react-query';
import type { LineAt } from '../../../model/code.ts';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { feedbackQuery, reviewQuery } from '../../data/queries.ts';

export function useWriteComment() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  return useMutation({
    mutationFn: ({ path, at, body }: { path: string; at: LineAt; body: string }) => client.call('comment.upsert', { changeSetId: change.id, anchor: { path, side: at.side, line: at.line }, body }),
    onSuccess: async (comment) => {
      queryClient.setQueryData(reviewQuery(client, change.id).queryKey, (now) => now && { ...now, comments: [...now.comments.filter((c) => c.id !== comment.id), comment] });
      await queryClient.invalidateQueries({ queryKey: feedbackQuery(client, change.id).queryKey });
    },
  });
}

export function useRemoveComment() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  return useMutation({
    mutationFn: (id: string) => client.call('comment.remove', { changeSetId: change.id, id }),
    onSuccess: async (_, id) => {
      queryClient.setQueryData(reviewQuery(client, change.id).queryKey, (now) => now && { ...now, comments: now.comments.filter((c) => c.id !== id) });
      await queryClient.invalidateQueries({ queryKey: feedbackQuery(client, change.id).queryKey });
    },
  });
}
