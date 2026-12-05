// Opening a side trip: from a name clicked in the code, a place in a lookup's answer, a skipped
// file peeked at, a unit's history, or a commit. A pane already on the tree is gone back to instead
// of opened twice. Either way it takes the focus, and glows a moment to show where it is.
//
// In a copy of somebody's review, a pane its reader has just asked for is read before it is kept:
// a copy holds what its author opened, so most of what a reader asks for is not in it, and such a
// pane is taken away again with the reason, rather than left standing empty. The panes the copy
// came with stay, whatever they hold.
import type { PaneTarget } from '@raven/protocol';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { commitQuery, fileQuery, linesHistoryQuery, lookupQuery, textQuery } from '../../data/queries.ts';
import { glowPane } from '../canvas/motion.ts';
import type { Origin } from '../canvas/store.ts';

export function useOpenTrip(): (target: PaneTarget, from: Origin) => void {
  const { canvas, client, host } = useReviewContext();
  const check = useCheckTrip();
  return (target, from) => {
    const { id, existing } = canvas.open(target, from, !client.shared);
    glowPane(host.querySelector(`[data-pane="${CSS.escape(id)}"]`));
    if (!existing) check(id, target);
  };
}

/** In a copy, a pane its reader has just asked for is read, and taken away again with the reason if the copy cannot show it. Elsewhere it does nothing. */
export function useCheckTrip(): (id: string, target: PaneTarget) => void {
  const { canvas, client, queryClient } = useReviewContext();
  const { change } = useChange();
  const say = useSay();
  const live = !client.shared;
  /** Reads what a pane shows, as the pane will. */
  const read = (t: PaneTarget): Promise<unknown> => {
    if (t.kind === 'symbol') return queryClient.fetchQuery(lookupQuery(client, change.id, t));
    if (t.kind === 'commit') return queryClient.fetchQuery(commitQuery(client, change.id, t.sha));
    // A line of inquiry's panel shows the notes, which a copy carries whole.
    if (t.kind === 'inquiry') return Promise.resolve();
    if (t.kind === 'history') return queryClient.fetchQuery(linesHistoryQuery(client, change.id, t.path, t.start, t.end));
    const f = change.files.find((x) => x.path === t.path);
    return f && (f.newBlob || f.oldBlob) ? queryClient.fetchQuery(fileQuery(client, change.id, t.path)) : queryClient.fetchQuery(textQuery(client, change.id, t.path, t.line));
  };
  return (id, target) => {
    if (live) return;
    read(target).then(
      () => canvas.asked.delete(id),
      (err: unknown) => {
        // In a copy the usual reason is no fault: the reader asks for what its author never opened, and the copy says so.
        if (!canvas.asked.delete(id)) return;
        canvas.closeTrip(id, false);
        say(err instanceof Error ? err.message : String(err));
      },
    );
  };
}
