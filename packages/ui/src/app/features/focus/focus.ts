// The Focus view (decision 0016): what an agent folded away, which of it holds, and the view a file's
// code is shown in. The reviewer's choice in the address comes first; else the view an agent asked
// for; else the one the person's settings name.
import { useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useMemo } from 'react';
import type { FocusFold, ShownAs } from '@raven/protocol';
import { foldsThatHold } from '../../../model/focus.ts';
import { notesOf } from '../../../model/notes.ts';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { focusQuery } from '../../data/queries.ts';
import { useInquiries } from '../notes/notes.ts';

const route = getRouteApi('/');

/** What an agent did to focus the review: its folds as written, and the view the review opens in. */
export function useFocusRecord() {
  const { client } = useReviewContext();
  const { change } = useChange();
  return useSuspenseQuery(focusQuery(client, change.id)).data;
}

/** The view a file's code is shown in: the reviewer's choice, else the agent's, else their settings'. */
export function useShownAs(): ShownAs {
  const chosen = route.useSearch({ select: (s) => s.view });
  const { view } = useFocusRecord();
  return chosen ?? view.shown;
}

/** The folds that hold, in every file: none stale, none on lines something is said about. */
export function useFolds(): FocusFold[] {
  const { folds } = useFocusRecord();
  const inquiries = useInquiries();
  const { review } = useChange();
  return useMemo(() => {
    if (!folds.length) return folds;
    const paths = [...new Set(folds.map((f) => f.path))];
    return foldsThatHold(folds, paths.flatMap((p) => notesOf(inquiries, p)), review.comments);
  }, [folds, inquiries, review.comments]);
}

const NONE: FocusFold[] = [];

/** The folds that hold in one file. */
export function useFoldsOf(path: string): FocusFold[] {
  const folds = useFolds();
  return useMemo(() => {
    const mine = folds.filter((f) => f.path === path);
    return mine.length ? mine : NONE;
  }, [folds, path]);
}
