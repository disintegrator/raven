// The notes written into the review (decision 0014): read from the host, the ones about a file, the
// line of inquiry being walked, and the reviewer's own written and taken away. A note explains: it
// is no comment, and nothing here touches the review's comments or its answer.
import { useMutation, useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMemo } from 'react';
import type { Inquiry } from '@raven/protocol';
import { notesOf, type NoteAt } from '../../../model/notes.ts';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { notesQuery } from '../../data/queries.ts';

const route = getRouteApi('/');
const NONE: Inquiry[] = [];

/** Every line of inquiry of the review. None until the host has said, or where it cannot. */
export function useInquiries(): Inquiry[] {
  const { client } = useReviewContext();
  const { change } = useChange();
  return useQuery(notesQuery(client, change.id)).data ?? NONE;
}

/** Every note about a file, wherever it is drawn: the open file, or a pane on a place in it. */
export function useNotesOf(path: string): NoteAt[] {
  const inquiries = useInquiries();
  return useMemo(() => notesOf(inquiries, path), [inquiries, path]);
}

/** The line of inquiry being walked, as the address names it, while it is still there. */
export function useWalked(): Inquiry | undefined {
  const inquiries = useInquiries();
  const id = route.useSearch({ select: (s) => s.inquiry });
  return inquiries.find((q) => q.id === id);
}

/** After a note is written or taken away, the notes as they now stand: what the next ask finds is then nothing new. */
function useReadAgain() {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  return async () => {
    const { inquiries } = await client.call('notes.get', { changeSetId: change.id });
    queryClient.setQueryData(notesQuery(client, change.id).queryKey, inquiries);
  };
}

/**
 * A note of the reviewer's own, under a line as it stands. It goes on the line of inquiry being
 * walked, else on one of their own, called Notes, which is begun when there is none. That one is
 * then the one walked, so the outline shows it.
 */
export function useAddNote() {
  const { client } = useReviewContext();
  const { change } = useChange();
  const walked = useWalked();
  const navigate = route.useNavigate();
  const readAgain = useReadAgain();
  return useMutation({
    mutationFn: ({ path, line, body }: { path: string; line: number; body: string }) =>
      client.call('notes.add', { changeSetId: change.id, ...(walked ? { inquiry: walked.id } : {}), stop: { path, line, body } }),
    onSuccess: async (inquiry) => {
      await readAgain();
      await navigate({ search: (s) => ({ ...s, inquiry: inquiry.id }) });
    },
  });
}

/** Takes a line of inquiry out of the review, or with `stop` one note of it. One left with no note goes with its last. */
export function useRemoveNote() {
  const { client } = useReviewContext();
  const { change } = useChange();
  const readAgain = useReadAgain();
  return useMutation({
    mutationFn: ({ inquiry, stop }: { inquiry: string; stop?: string }) => client.call('notes.remove', { changeSetId: change.id, id: inquiry, ...(stop ? { stop } : {}) }),
    onSuccess: readAgain,
  });
}
