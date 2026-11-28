// Keeping the reader's place while the code is drawn again: the line at the top of the view stays
// where it is, whatever was folded or unfolded above it. A line no longer shown hands its place to
// the next one that is. A reader at the very top stays at the top.
import { flushSync } from 'react-dom';
import { atOrPast } from '../../../model/code.ts';

/** A line by its numbers on the two sides (0 where it has none), and how far down the page it stands. */
export interface LinePlace {
  o: number;
  n: number;
  y: number;
}

const LINE = '[data-line]';
const numbers = (el: HTMLElement) => ({ o: Number(el.dataset.o) || 0, n: Number(el.dataset.n) || 0 });

/** The first line in view under the file's header, which stays at the top of the view over the code. */
function topLine(scroller: HTMLElement): LinePlace | undefined {
  if (scroller.scrollTop <= 0) return undefined;
  const top = scroller.getBoundingClientRect().top;
  const edge = Math.max(top, scroller.querySelector('[data-file-head]')?.getBoundingClientRect().bottom ?? top);
  for (const el of scroller.querySelectorAll<HTMLElement>(LINE)) {
    const box = el.getBoundingClientRect();
    if (box.bottom > edge + 1) return { ...numbers(el), y: box.top };
  }
  return undefined;
}

/**
 * Makes a change that draws the code again, at once, and puts the reader back where they were.
 * With `at`, that line is put at that height instead: a folded run opens where its button was.
 */
export function keepPlace(scroller: HTMLElement | null, change: () => void, at?: LinePlace): void {
  const place = at ?? (scroller ? topLine(scroller) : undefined);
  flushSync(change);
  if (!scroller || !place) return;
  const lines = [...scroller.querySelectorAll<HTMLElement>(LINE)];
  const line = lines.find((el) => atOrPast(numbers(el), place)) ?? lines.at(-1);
  if (line) scroller.scrollTop += line.getBoundingClientRect().top - place.y;
}
