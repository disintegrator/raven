// Walking a line of inquiry on the canvas (decision 0014, point 5): its stops laid out as one line
// of panes, in their order, and the walk going to one of them. A first stop in a file of the change
// makes that file your place; every other stop is a pane on a place, opened from the stop before
// it. Walked again, the panes that are open are gone back to: nothing opens twice. The inquiry
// walked goes in the address, with the file, in one step.
import { getRouteApi } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Inquiry, PaneTarget } from '@raven/protocol';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { WalkProvider, type Walk } from '../notes/walk.tsx';
import { useCheckTrip } from '../trips/open.ts';
import { glowPane, lineIn, showLineWhenThere } from './motion.ts';

const route = getRouteApi('/');

export function WalkOnCanvas({ children }: { children: ReactNode }) {
  return <WalkProvider value={useCanvasWalk()}>{children}</WalkProvider>;
}

function useCanvasWalk(): Walk {
  const { canvas, client, host } = useReviewContext();
  const { change } = useChange();
  const navigate = route.useNavigate();
  const check = useCheckTrip();
  return (inquiry: Inquiry, at = 0) => {
    const first = inquiry.stops[0];
    if (!first) return;
    const rooted = change.files.some((f) => f.path === first.path && f.disposition === 'shown');
    canvas.toggleMap(false);
    if (rooted) canvas.goTo(first.path, 'none');
    const place = canvas.view().place;
    const stops = rooted ? inquiry.stops.slice(1) : inquiry.stops;
    const targets = stops.map((stop): PaneTarget => ({ kind: 'place', path: stop.path, line: stop.line ?? 1 }));
    const opened = canvas.openLine(place, targets, 'home', !client.shared);
    for (const [i, pane] of opened.entries()) if (!pane.existing) check(pane.id, targets[i]!);
    const panes = [...(rooted ? ['home'] : []), ...opened.map((p) => p.id)];
    const n = Math.min(at, inquiry.stops.length - 1);
    const pid = panes[n]!;
    const stop = inquiry.stops[n]!;
    void navigate({ search: (s) => ({ ...s, inquiry: inquiry.id, file: place, unit: s.file === place ? s.unit : undefined }) });
    canvas.setFocus(pid);
    if (pid !== 'home') return glowPane(host.querySelector(`[data-pane="${CSS.escape(pid)}"]`));
    if (stop.line) showLineWhenThere(host, lineIn(stop.path, stop.line));
    else host.querySelector<HTMLElement>(`[data-root="${CSS.escape(stop.path)}"] [data-scroller]`)?.scrollTo({ top: 0 });
  };
}
