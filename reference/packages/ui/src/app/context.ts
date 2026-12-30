// What every route is given: the host's client, the cache of what was read through it, the app's
// root element, where the keys are listened for, and the canvas, which outlives any one screen.
import type { QueryClient } from '@tanstack/react-query';
import type { ReviewClient } from '../client.ts';
import type { CanvasStore } from './features/canvas/store.ts';

export interface ReviewContext {
  client: ReviewClient;
  queryClient: QueryClient;
  host: HTMLElement;
  canvas: CanvasStore;
}
