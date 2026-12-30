// Walking a line of inquiry: going to the panel it opens with, or to one of its stops. Every part
// that offers it (the outline's list, the panel's stops, a note's Previous stop and Next stop) asks
// for it here. The walk is the canvas's, which lays the panel and the stops out as one line of panes
// (canvas/walk.tsx): it gives its walk to <WalkProvider> around the screen, and every part here walks
// with it. It sets `inquiry` in the address: the outline and the reviewer's own notes read it.
import { createContext, useContext } from 'react';
import type { Inquiry } from '@raven/protocol';

/** Goes to the stop numbered `at` (from 0) of a line of inquiry; with none, to the panel it opens with. */
export type Walk = (inquiry: Inquiry, at?: number) => void;

const WalkContext = createContext<Walk | undefined>(undefined);

/** Where the canvas gives its walk to every part that offers one. */
export const WalkProvider = WalkContext.Provider;

export function useWalk(): Walk {
  return useContext(WalkContext)!;
}
