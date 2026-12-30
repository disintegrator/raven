// Asking the language servers again, after something changed which of them may run: panes that were
// told a server was not allowed are answered, and those that had a server no longer do. A pane still
// waiting for its server is left waiting.
import type { QueryClient } from '@tanstack/react-query';
import type { Precise } from '../../data/queries.ts';

export function refreshLookups(queryClient: QueryClient, changeSetId: string): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['precise', changeSetId], predicate: (q) => (q.state.data as Precise | undefined)?.status !== 'pending' });
}
