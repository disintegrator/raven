// Asks every five seconds how the follow-ups stand (an agent replies through another process), and
// says so when a reply arrives. A copy of a review has the threads it came with: nobody replies in
// it. Drawn once, by the outline, which is always there.
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Thread } from '@raven/protocol';
import { freshReplies, freshReplyInWords } from '../../../model/threads.ts';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { threadsQuery } from '../../data/queries.ts';

const EVERY_MS = 5000;

export function ThreadsWatch() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const say = useSay();
  useQuery({ ...threadsQuery(client, change.id), refetchInterval: client.shared ? false : EVERY_MS, refetchIntervalInBackground: true });

  // What the host said is compared with what it said before: a reply that was not there is news,
  // also when it comes with the threads read again after this page wrote (setQueryData).
  const listen = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      const { queryKey } = threadsQuery(client, change.id);
      const hash = queryKey.join(' ');
      let known: readonly Thread[] | undefined = queryClient.getQueryData(queryKey);
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success' || event.query.queryKey.join(' ') !== hash) return;
        const now = event.query.state.data as Thread[];
        const fresh = known ? freshReplies(known, now) : [];
        known = now;
        const last = fresh.at(-1);
        if (last) say(fresh.length > 1 ? `${freshReplyInWords(last)} And ${fresh.length - 1} more.` : freshReplyInWords(last));
      });
    },
    [queryClient, client, change.id, say],
  );
  return <span hidden ref={listen} />;
}
