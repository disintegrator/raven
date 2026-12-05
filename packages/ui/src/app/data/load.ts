// Reading the change from the host: the change itself, then its units and the review of it, which
// are asked for by the name the host gave the change.
import type { QueryClient } from '@tanstack/react-query';
import type { ReviewClient } from '../../client.ts';
import { changeQuery, focusQuery, reviewQuery, segmentsQuery, type Scope } from './queries.ts';

interface Reader {
  client: ReviewClient;
  queryClient: QueryClient;
}

/** Reads what the review's screen shows, unless it is known already. The route waits for this. */
export async function loadChange({ client, queryClient }: Reader, scope: Scope): Promise<void> {
  const change = await queryClient.query({ ...changeQuery(client, scope), staleTime: 'static' });
  await Promise.all([
    queryClient.query({ ...segmentsQuery(client, change.id), staleTime: 'static' }),
    queryClient.query({ ...reviewQuery(client, change.id), staleTime: 'static' }),
    // The view the review opens in is known before it is drawn: it never shows one view, then another.
    queryClient.query(focusQuery(client, change.id)),
  ]);
}

/**
 * Reads it all again, after something changed what the review takes in: a rule, a file shown after
 * all. The host may then know the change by another name, and no longer by the old one. So the
 * change is asked for first, and nothing is shown of it until its units, its review and its focus have come
 * too: the screen goes from the old change to the new one in one step.
 */
export async function reloadChange({ client, queryClient }: Reader, scope: Scope): Promise<void> {
  const change = await client.openChange(scope);
  const segments = segmentsQuery(client, change.id);
  const review = reviewQuery(client, change.id);
  const focus = focusQuery(client, change.id);
  await Promise.all([queryClient.fetchQuery({ ...segments, staleTime: 0 }), queryClient.fetchQuery({ ...review, staleTime: 0 }), queryClient.fetchQuery({ ...focus, staleTime: 0 })]);
  const shown = changeQuery(client, scope);
  queryClient.setQueryData(shown.queryKey, change);
  // Whatever else was read is asked for again when it is next shown.
  const fresh = new Set([shown.queryKey, segments.queryKey, review.queryKey, focus.queryKey].map((key) => JSON.stringify(key)));
  await queryClient.invalidateQueries({ predicate: (query) => !fresh.has(JSON.stringify(query.queryKey)) });
}
