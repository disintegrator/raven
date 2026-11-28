// The app's router. A host says where the router may keep its place: in the page's address, in the
// address's fragment (a shared review, whose address is a file), or nowhere outside the page
// (Paseo's panel, whose address is Paseo's).
import { QueryClientProvider } from '@tanstack/react-query';
import { createBrowserHistory, createHashHistory, createMemoryHistory, createRouter, defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router';
import type { ReviewContext } from './context.ts';
import { routeTree } from './routeTree.gen.ts';

export type Place = 'address' | 'fragment' | 'memory';

export interface RouterOptions extends ReviewContext {
  place: Place;
  /** The path the page is served under: "" at the top, "/r/abc" below it. */
  base: string;
  /** Search params of the page's address that are the host's own, such as the key a page is served with. */
  keep: readonly string[];
}

export function createReviewRouter({ place, base, keep, ...context }: RouterOptions) {
  const view = context.host.ownerDocument.defaultView;
  return createRouter({
    routeTree,
    context,
    basepath: base || '/',
    history: place === 'address' ? createBrowserHistory({ window: view ?? undefined }) : place === 'fragment' ? createHashHistory({ window: view ?? undefined }) : createMemoryHistory(),
    // TanStack Query decides what is fresh.
    defaultPreloadStaleTime: 0,
    Wrap: ({ children }) => <QueryClientProvider client={context.queryClient}>{children}</QueryClientProvider>,
    ...(place === 'address' && view ? hostParams(new URLSearchParams(view.location.search), keep) : {}),
  });
}

/**
 * The host's own search params stay in every address the app writes, as they were when the app was
 * mounted, and no route reads them.
 */
function hostParams(now: URLSearchParams, keep: readonly string[]) {
  const own = new URLSearchParams();
  for (const name of keep) {
    const value = now.get(name);
    if (value !== null) own.set(name, value);
  }
  const mine = own.toString();
  return {
    parseSearch: (text: string) => {
      const all: Record<string, unknown> = defaultParseSearch(text);
      for (const name of keep) delete all[name];
      return all;
    },
    stringifySearch: (search: Record<string, unknown>) => {
      const rest = defaultStringifySearch(search);
      if (!mine) return rest;
      return `?${mine}${rest ? `&${rest.slice(1)}` : ''}`;
    },
  };
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createReviewRouter>;
  }
}
