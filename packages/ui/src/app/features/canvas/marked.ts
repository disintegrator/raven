// The names a side trip was opened for, marked where they were clicked: in the pane the focused pane
// was opened from, every place that name is written after the same qualifier. The code's names are
// in HTML made once for each line (features/code/line.tsx), so they are marked on the page, by the
// body's ref: when the pane in focus changes, the ref is given again, and the marks follow.
import { useCallback, useRef } from 'react';
import type { PaneTarget } from '@raven/protocol';

export function useMarkNames(marked: PaneTarget | undefined): (el: HTMLElement | null) => void {
  const at = useRef<HTMLElement | null>(null);
  return useCallback(
    (el: HTMLElement | null) => {
      for (const name of at.current?.querySelectorAll('[data-name][data-on]') ?? []) name.removeAttribute('data-on');
      at.current = el;
      if (!el || marked?.kind !== 'symbol') return;
      for (const name of el.querySelectorAll<HTMLElement>('[data-name]')) {
        if (name.dataset.name === marked.name && (name.dataset.q ?? '') === (marked.qualifier ?? '')) name.setAttribute('data-on', '');
      }
    },
    [marked],
  );
}
