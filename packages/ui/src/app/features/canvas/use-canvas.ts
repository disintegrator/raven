// The canvas, for a part that draws it or acts on it: the store, and the canvas as it is with the
// address followed. A part reads it here and is drawn again when it changes.
import { getRouteApi } from '@tanstack/react-router';
import { useMemo, useSyncExternalStore } from 'react';
import { isFileRoot } from '../../../model/canvas.ts';
import { useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import type { CanvasView } from './store.ts';

const route = getRouteApi('/');

/**
 * The canvas as it is drawn; the tree the address names as your place (a panel's, by `tree`, else
 * the file's), which may not be your place yet; the file the outline marks; and the files the change shows.
 */
export function useCanvas(): { view: CanvasView; address: string; file: string; shown: ReadonlySet<string> } {
  const { canvas } = useReviewContext();
  const state = useSyncExternalStore(canvas.subscribe, canvas.getSnapshot);
  const { order, current } = useOutline();
  const { tree, file: named } = route.useSearch();
  const shown = useMemo(() => new Set(order.map((f) => f.path)), [order]);
  const file = current?.path ?? '';
  // An address that names no tree and no file goes back to where the kept canvas was.
  const panel = tree && !isFileRoot(tree) ? tree : !named ? canvas.keptTree : undefined;
  const address = panel ?? file;
  return { view: canvas.view(state, address, shown), address, file, shown };
}

/**
 * Makes a tree your place, by the address: a panel's by `tree`; a file's by `file`, with the unit that
 * was in focus in it when it is open on the canvas.
 */
export function useGoToFile(): (id: string | undefined) => void {
  const { canvas } = useReviewContext();
  const navigate = route.useNavigate();
  return (id) => {
    if (!id) return;
    if (isFileRoot(id)) void navigate({ search: (s) => ({ ...s, tree: undefined, file: id, unit: canvas.unitOf(id) }) });
    else void navigate({ search: (s) => ({ ...s, tree: id }) });
  };
}
