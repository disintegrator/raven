// Walking a line of inquiry on the canvas. Its panel starts a tree of its own (decision 0018): the
// question, who began it, its summary in Markdown, its stops. The stops follow it on one lane, in
// their order, in panes on their places, each opened from the one before (`walkPanes`, decision 0020). The tree goes just below the tree
// you were in, and becomes your place; the file you were in stays where it was. Walked again, the
// tree and the panes that are open are gone back to: nothing opens twice. The tree and the inquiry
// walked go in the address, in one step.
import { getRouteApi } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Inquiry, PaneTarget } from '@raven/protocol';
import { walkPanes } from '@raven/protocol/capture';
import { useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { WalkProvider, type Walk } from '../notes/walk.tsx';
import { useCheckTrip } from '../trips/open.ts';
import { glowPane, showStopWhenThere } from './motion.ts';

const route = getRouteApi('/');

export function WalkOnCanvas({ children }: { children: ReactNode }) {
  return <WalkProvider value={useCanvasWalk()}>{children}</WalkProvider>;
}

function useCanvasWalk(): Walk {
  const { canvas, client, host } = useReviewContext();
  const navigate = route.useNavigate();
  const check = useCheckTrip();
  const { current } = useOutline();
  return (inquiry: Inquiry, at?: number) => {
    canvas.toggleMap(false);
    const tree = canvas.openTree({ kind: 'inquiry', id: inquiry.id, title: inquiry.title });
    canvas.goTo(tree, 'none');
    const panes = walkPanes(inquiry.stops);
    const targets = panes.map((p): PaneTarget => ({ kind: 'place', path: p.path, line: p.line, ...(p.end !== undefined ? { end: p.end } : {}), inquiry: inquiry.id }));
    const opened = canvas.openLine(tree, targets, 'home', !client.shared);
    for (const [i, pane] of opened.entries()) if (!pane.existing) check(pane.id, targets[i]!);
    void navigate({ search: (s) => ({ ...s, inquiry: inquiry.id, tree, file: s.file ?? current?.path }) });
    // Begun, the walk shows the panel at the view's left edge, its first stop beside it. A stop is gone to.
    // A stop is gone to in the pane that holds it.
    const holds = at === undefined || at < 0 ? -1 : panes.findIndex((p) => p.stops.includes(Math.min(at, inquiry.stops.length - 1)));
    const stop = holds < 0 ? undefined : opened[holds]?.id;
    if (stop) canvas.setFocus(stop);
    else {
      canvas.setFocus('home', { quiet: true });
      if (opened[0]) canvas.revealLeading('home', opened[0].id);
      else canvas.reveal('home');
    }
    glowPane(host.querySelector(stop ? `[data-pane="${CSS.escape(stop)}"]` : `[data-root="${CSS.escape(tree)}"]`));
    // In its pane, the stop gone to: a pane can hold several.
    const to = stop && at !== undefined ? inquiry.stops[Math.min(at, inquiry.stops.length - 1)] : undefined;
    if (stop && to) showStopWhenThere(host, stop, to);
  };
}
