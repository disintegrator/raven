// The canvas, for a part that draws it or acts on it: the store, and the canvas as it is with the
// address followed. A part reads it here and is drawn again when it changes.
import { getRouteApi } from '@tanstack/react-router';
import { useMemo, useSyncExternalStore } from 'react';
import { useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import type { CanvasView } from './store.ts';

const route = getRouteApi('/');

/** The canvas as it is drawn; the file the address names, which may not be your place yet; and the files the change shows. */
export function useCanvas(): { view: CanvasView; address: string; shown: ReadonlySet<string> } {
  const { canvas } = useReviewContext();
  const state = useSyncExternalStore(canvas.subscribe, canvas.getSnapshot);
  const { order, current } = useOutline();
  const shown = useMemo(() => new Set(order.map((f) => f.path)), [order]);
  const address = current?.path ?? '';
  return { view: canvas.view(state, address, shown), address, shown };
}

/** Makes a file your place, by the address: with the unit that was in focus in it, when it is open on the canvas. */
export function useGoToFile(): (path: string | undefined) => void {
  const { canvas } = useReviewContext();
  const navigate = route.useNavigate();
  return (path) => {
    if (path) void navigate({ search: (s) => ({ ...s, file: path, unit: canvas.unitOf(path) }) });
  };
}
