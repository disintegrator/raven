// Asks every five seconds what an agent did to focus the review (decision 0016), as the notes are
// asked for. When an agent asks for a view, it is shown on this page whatever the reviewer chose
// here before, and the page says so; the reviewer can choose again, and theirs stands until an agent
// asks again. When an agent folds lines away, the page says so too. A copy of a review has what it
// came with. Drawn once, by the outline, which is always there.
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback } from 'react';
import type { MethodOutput } from '@raven/protocol';
import { foldSize } from '../../../model/focus.ts';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { focusQuery } from '../../data/queries.ts';
import { plural } from '../../lib/format.ts';

const EVERY_MS = 5000;
const route = getRouteApi('/');

type Focus = MethodOutput<'focus.get'>;

/** What an agent did since the page last asked, in words: undefined for nothing. */
export function focusNews(before: Focus, now: Focus): { view?: string; folds?: string } {
  const out: { view?: string; folds?: string } = {};
  if (now.view.by === 'agent' && now.view.at !== before.view.at) out.view = `An agent asked for the ${now.view.shown === 'file' ? 'File' : now.view.shown === 'diff' ? 'Diff' : 'Focus'} view.`;
  if (now.at !== before.at) {
    const lines = now.folds.reduce((n, f) => n + foldSize(f), 0);
    out.folds = now.folds.length ? `An agent folded ${plural(lines, 'changed line')} away, in ${plural(now.folds.length, 'run')}. They show in the Focus view as one row each.` : 'An agent unfolded what it had folded.';
  }
  return out;
}

export function FocusWatch() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const say = useSay();
  const navigate = route.useNavigate();
  useQuery({ ...focusQuery(client, change.id), refetchInterval: client.shared ? false : EVERY_MS, refetchIntervalInBackground: true });

  const listen = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const { queryKey } = focusQuery(client, change.id);
      const hash = queryKey.join(' ');
      let known: Focus | undefined = queryClient.getQueryData(queryKey);
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success' || event.query.queryKey.join(' ') !== hash) return;
        const now = event.query.state.data as Focus;
        const news = known ? focusNews(known, now) : {};
        known = now;
        // The agent's view takes the place of the reviewer's choice: it is taken out of the address.
        if (news.view) void navigate({ search: (s) => ({ ...s, view: undefined }), replace: true });
        const said = [news.view, news.folds].filter(Boolean).join(' ');
        if (said) say(said);
      });
    },
    [queryClient, client, change.id, say, navigate],
  );
  return <span hidden ref={listen} />;
}
