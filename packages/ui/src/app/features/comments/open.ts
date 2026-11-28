// Opens the comments sheet. What it shows of them is read afresh: they may have been written,
// sent or taken away since it was last open, here or by the host.
import { getRouteApi } from '@tanstack/react-router';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { agentsQuery, feedbackQuery } from '../../data/queries.ts';

const route = getRouteApi('/');

export function useOpenComments() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const navigate = route.useNavigate();
  return () => {
    void queryClient.invalidateQueries({ queryKey: feedbackQuery(client, change.id).queryKey });
    void queryClient.invalidateQueries({ queryKey: agentsQuery(client).queryKey });
    void navigate({ search: (s) => ({ ...s, sheet: 'comments' as const }) });
  };
}
