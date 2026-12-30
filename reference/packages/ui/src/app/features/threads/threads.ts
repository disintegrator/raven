// The follow-ups written under notes and an agent's replies (decision 0026): read from the host, the
// thread under one note, the reviewer's own written, changed and taken away, and asking them. Asking
// never takes a review's comments or its answer with it: a follow-up is a question, not a comment.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Thread, ThreadOn } from '@raven/protocol';
import { goneThreadsIn, sameOn } from '../../../model/threads.ts';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { answerQuery, threadsQuery } from '../../data/queries.ts';
import { useAnswer } from '../answer/watch.ts';

const NONE: Thread[] = [];

/** Every thread of the review. None until the host has said, or where it cannot. */
export function useThreads(): Thread[] {
  const { client } = useReviewContext();
  const { change } = useChange();
  return useQuery(threadsQuery(client, change.id)).data ?? NONE;
}

/** The thread under a note, or a line of inquiry's summary. Drawn again only when that thread changes. */
export function useThread(on: ThreadOn): Thread | undefined {
  const { client } = useReviewContext();
  const { change } = useChange();
  const { inquiry, stop } = on;
  const select = useCallback((all: Thread[]) => all.find((t) => !t.gone && sameOn(t.on, { inquiry, ...(stop ? { stop } : {}) })), [inquiry, stop]);
  return useQuery({ ...threadsQuery(client, change.id), select }).data;
}

/** The threads of a line of inquiry whose note has gone: they stay with the line of inquiry. */
export function useGoneThreads(inquiry: string): Thread[] {
  const { client } = useReviewContext();
  const { change } = useChange();
  const select = useCallback((all: Thread[]) => goneThreadsIn(all, inquiry), [inquiry]);
  return useQuery({ ...threadsQuery(client, change.id), select }).data ?? NONE;
}

/** Does this page offer follow-ups: a live review that an agent that takes them has. */
export function useOffersFollowups(): boolean {
  const { client } = useReviewContext();
  const { data } = useAnswer();
  return !client.shared && !!client.answers && data?.followups === true;
}

/** After a follow-up is written, changed, taken away or asked, the threads as they now stand. */
function useReadAgain() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  return async () => {
    const { threads } = await client.call('threads.get', { changeSetId: change.id });
    queryClient.setQueryData(threadsQuery(client, change.id).queryKey, threads);
  };
}

/** Writes a follow-up under a note (`on`), as a draft; or with `id` in place of one no agent has yet. */
export function useWriteFollowup() {
  const { client } = useReviewContext();
  const { change } = useChange();
  const readAgain = useReadAgain();
  return useMutation({
    mutationFn: (input: { on: ThreadOn; body: string } | { id: string; body: string }) => client.call('threads.write', { changeSetId: change.id, ...input }),
    onSuccess: readAgain,
  });
}

/** Takes away a follow-up no agent has yet. */
export function useRemoveFollowup() {
  const { client } = useReviewContext();
  const { change } = useChange();
  const readAgain = useReadAgain();
  return useMutation({
    mutationFn: (id: string) => client.call('threads.remove', { changeSetId: change.id, id }),
    onSuccess: readAgain,
  });
}

/** Asks every follow-up not asked yet; or with ids those, asked again. Says how many, and whether an agent has them. */
export function useAsk() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const readAgain = useReadAgain();
  return useMutation({
    mutationFn: (ids?: string[]) => client.answers!.ask(change.id, ids),
    onSettled: async () => {
      await readAgain();
      await queryClient.invalidateQueries({ queryKey: answerQuery(client).queryKey });
    },
  });
}
