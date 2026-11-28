// The change under review and what the outline makes of it. The route has read all of it before
// anything is drawn, so a part that asks here has its answer at once.
import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMemo } from 'react';
import { outlineGroups, outlineOrder, segmentsByPath } from '../../model/outline.ts';
import { useReviewContext } from './context.ts';
import { reloadChange } from './load.ts';
import { changeQuery, reviewQuery, segmentsQuery } from './queries.ts';

const route = getRouteApi('/');

/** The change, its units, and the review of it so far. */
export function useChange() {
  const { client } = useReviewContext();
  const { scope } = route.useSearch();
  const { data: change } = useSuspenseQuery(changeQuery(client, scope));
  const { data: segments } = useSuspenseQuery(segmentsQuery(client, change.id));
  const { data: review } = useSuspenseQuery(reviewQuery(client, change.id));
  return { change, segments, review };
}

/**
 * The shown files as the outline lists them, and the one that is open: the address's, else the one
 * the canvas kept with the review was at, else the first.
 */
export function useOutline() {
  const { canvas } = useReviewContext();
  const { change, segments } = useChange();
  const { mode, file } = route.useSearch();
  const groups = useMemo(() => outlineGroups(mode, change.files.filter((f) => f.disposition === 'shown')), [mode, change]);
  const order = useMemo(() => outlineOrder(groups), [groups]);
  const unitsByPath = useMemo(() => segmentsByPath(segments), [segments]);
  const current = order.find((f) => f.path === file) ?? order.find((f) => f.path === canvas.kept) ?? order[0];
  return { groups, order, unitsByPath, current };
}

/** Reads the change again, for a part that has just changed what the review takes in. */
export function useReloadChange(): () => Promise<void> {
  const context = useReviewContext();
  const { scope } = route.useSearch();
  return () => reloadChange(context, scope);
}

/** The change as it stands now, for a part that has just read it again and says what came of it. */
export function useLatestChange() {
  const { client, queryClient } = useReviewContext();
  const { scope } = route.useSearch();
  return () => queryClient.getQueryData(changeQuery(client, scope).queryKey);
}
