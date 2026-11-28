// What a host calls to put the review app into an element of its page. The host knows nothing of
// what the app is built from, and the app nothing of the host beyond its client and its theme.
import { QueryClient } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createRoot } from 'react-dom/client';
import type { HostTheme, ReviewClient } from '../client.ts';
import { reloadChange } from './data/load.ts';
import { CanvasStore } from './features/canvas/store.ts';
import { createReviewRouter, type Place } from './router.tsx';
import { ensureStyle } from './styles/sheet.ts';
import { applyTheme } from './theme/host.ts';

export interface ReviewApp {
  readonly root: HTMLElement;
  setTheme(theme: HostTheme): void;
  /** Reads everything again from the host. */
  reload(): Promise<void>;
  destroy(): void;
}

export interface MountOptions {
  /**
   * Where the app may keep its place (the file open, the sheet shown): in the page's address, so
   * that a reload or a link comes back to it; in the address's fragment, for a page opened from a
   * file; or in memory, when the address is somebody else's. Memory when not given.
   */
  place?: Place;
  /** The path the page is served under, when it is not the top: "/r/abc". */
  base?: string;
  /** Search params of the page's address that are the host's own: kept in every address the app writes. */
  keep?: readonly string[];
}

export function mountReview(container: HTMLElement, client: ReviewClient, theme: HostTheme, options: MountOptions = {}): ReviewApp {
  const doc = container.ownerDocument;
  ensureStyle(doc);
  const root = doc.createElement('div');
  root.className = 'raven-root';
  // The keys are listened for here, so it has to be able to hold the focus.
  root.tabIndex = -1;
  // Paseo sets its interface font on every element of its page but those under [data-pmono], with a
  // selector that outranks a class. Marked so, the app sets its own fonts.
  root.dataset.pmono = '';
  applyTheme(root, theme);
  container.append(root);

  const queryClient = new QueryClient({
    // What the host says changes when the reviewer does something, and the app then asks again.
    defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } },
  });
  const canvas = new CanvasStore(client);
  const router = createReviewRouter({ client, queryClient, host: root, canvas, place: options.place ?? 'memory', base: options.base ?? '', keep: options.keep ?? [] });
  const tree = createRoot(root);
  tree.render(<RouterProvider router={router} />);

  return {
    root,
    setTheme: (next) => applyTheme(root, next),
    reload: () => reloadChange({ client, queryClient }, router.state.location.search.scope ?? 'all'),
    destroy: () => {
      canvas.dispose();
      tree.unmount();
      queryClient.clear();
      root.remove();
    },
  };
}
