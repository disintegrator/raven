// Walking a line of inquiry on the canvas: its panel and its stops laid out as one line of panes, in
// their order, and the walk going to one of them. The panel comes first: the question, who began it,
// its summary in Markdown, its stops. Each stop is then a pane on a place, opened from the one before.
// A first stop in a file of the change makes that file your place, so the line hangs from it. Walked
// again, the panes that are open are gone back to: nothing opens twice. The inquiry walked goes in
// the address, with the file, in one step.
import { getRouteApi } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Inquiry, PaneTarget } from '@raven/protocol';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { WalkProvider, type Walk } from '../notes/walk.tsx';
import { useCheckTrip } from '../trips/open.ts';
import { glowPane } from './motion.ts';

const route = getRouteApi('/');

export function WalkOnCanvas({ children }: { children: ReactNode }) {
  return <WalkProvider value={useCanvasWalk()}>{children}</WalkProvider>;
}

function useCanvasWalk(): Walk {
  const { canvas, client, host } = useReviewContext();
  const { change } = useChange();
  const navigate = route.useNavigate();
  const check = useCheckTrip();
  return (inquiry: Inquiry, at?: number) => {
    const first = inquiry.stops[0];
    if (!first) return;
    canvas.toggleMap(false);
    if (change.files.some((f) => f.path === first.path && f.disposition === 'shown')) canvas.goTo(first.path, 'none');
    const place = canvas.view().place;
    const targets: PaneTarget[] = [
      { kind: 'inquiry', id: inquiry.id, title: inquiry.title },
      ...inquiry.stops.map((stop): PaneTarget => ({ kind: 'place', path: stop.path, line: stop.line ?? 1 })),
    ];
    const opened = canvas.openLine(place, targets, 'home', !client.shared);
    for (const [i, pane] of opened.entries()) if (!pane.existing) check(pane.id, targets[i]!);
    // The panel is pane 0, stop n is pane n + 1.
    const n = at === undefined || at < 0 ? 0 : Math.min(at, inquiry.stops.length - 1) + 1;
    const pid = opened[n]!.id;
    void navigate({ search: (s) => ({ ...s, inquiry: inquiry.id, file: place, unit: s.file === place ? s.unit : undefined }) });
    // Begun, the walk shows the panel first in the view, its first stop beside it: what is before the panel is not part of it.
    if (n === 0) {
      canvas.setFocus(pid, { quiet: true });
      canvas.revealLeading(pid, opened[1]!.id);
    } else canvas.setFocus(pid);
    glowPane(host.querySelector(`[data-pane="${CSS.escape(pid)}"]`));
  };
}
