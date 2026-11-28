// Asks every five seconds whether anything was written into the review (decision 0014, point 11),
// and says so when a line of inquiry arrives or is written again. A copy of a review has the notes
// it came with: nobody writes more into it. Drawn once, by the outline, which is always there.
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Inquiry } from '@raven/protocol';
import { freshInquiries, freshInWords } from '../../../model/notes.ts';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { notesQuery } from '../../data/queries.ts';

const EVERY_MS = 5000;

export function NotesWatch() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const say = useSay();
  useQuery({ ...notesQuery(client, change.id), refetchInterval: client.shared ? false : EVERY_MS, refetchIntervalInBackground: true });

  // What the host said is compared with what it said before. What this page wrote itself is set
  // in place of the notes (setQueryData), and is not news to it.
  const listen = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const { queryKey } = notesQuery(client, change.id);
      const hash = queryKey.join(' ');
      let known: readonly Inquiry[] | undefined = queryClient.getQueryData(queryKey);
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success' || event.query.queryKey.join(' ') !== hash) return;
        const now = event.query.state.data as Inquiry[];
        const fresh = known && !event.action.manual ? freshInquiries(known, now) : [];
        known = now;
        const last = fresh.at(-1);
        if (last) say(freshInWords(last));
      });
    },
    [queryClient, client, change.id, say],
  );
  return <span hidden ref={listen} />;
}
