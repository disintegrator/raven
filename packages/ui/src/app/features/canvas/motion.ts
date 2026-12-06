// What moves on the canvas besides the view: a pane that opens, or is gone back to, glows for a
// moment; a line shown in a file glows where it is. Played with the browser's own animations, so
// that nothing is drawn again for them, and not at all for a reader who asks for less motion.
import { color } from '../../theme/tokens.stylex.ts';

const still = (el: Element) => !!el.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A pane opened, or gone back to. */
export function glowPane(pane: Element | null) {
  if (!pane || still(pane)) return;
  pane.animate([{ backgroundColor: `color-mix(in srgb, ${color.accentText} 22%, ${color.surface0})` }, {}], { duration: 1000, easing: 'ease-out' });
}

/** Puts a line in the middle of the pane that scrolls it, and makes it glow. Only that pane scrolls: never the canvas. */
export function showLine(line: HTMLElement) {
  const scroller = line.closest<HTMLElement>('[data-scroller]');
  if (scroller) {
    const box = line.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    scroller.scrollTop += box.top - view.top - (view.height - box.height) / 2;
  }
  if (!still(line)) line.animate([{ backgroundColor: `color-mix(in srgb, ${color.accentText} 45%, transparent)` }, {}], { duration: 1600, easing: 'ease-out' });
}

/** Shows a line of a file once it is there: at once, or when the file's code has come. Gives up after a few seconds. */
export function showLineWhenThere(root: HTMLElement, selector: string) {
  const now = root.querySelector<HTMLElement>(selector);
  if (now) return showLine(now);
  const watch = new MutationObserver(() => {
    const line = root.querySelector<HTMLElement>(selector);
    if (!line) return;
    watch.disconnect();
    showLine(line);
  });
  watch.observe(root, { childList: true, subtree: true });
  setTimeout(() => watch.disconnect(), 5000);
}

/**
 * Brings a stop of a walk into view in its pane, once the pane's code has come: its first line near
 * the top, or its note when it is about the whole file; and its note glows. A pane can hold several
 * stops (decision 0020), so going to one is going to where it is in its pane. Only that pane scrolls.
 */
export function showStopWhenThere(root: HTMLElement, pane: string, stop: { id: string; line?: number | undefined }) {
  const inPane = `[data-pane="${CSS.escape(pane)}"]`;
  const noteAt = `${inPane} [data-note="${CSS.escape(stop.id)}"]`;
  const show = (note: HTMLElement) => {
    const first = stop.line !== undefined ? root.querySelector<HTMLElement>(`${inPane} [data-line][data-n="${stop.line}"]`) : null;
    const to = first ?? note;
    const scroller = to.closest<HTMLElement>('[data-scroller]');
    if (scroller) scroller.scrollTop += to.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 48;
    if (!still(note)) note.animate([{ boxShadow: `0 0 0 2px ${color.note}` }, {}], { duration: 1400, easing: 'ease-out' });
  };
  const now = root.querySelector<HTMLElement>(noteAt);
  if (now) return show(now);
  const watch = new MutationObserver(() => {
    const note = root.querySelector<HTMLElement>(noteAt);
    if (!note) return;
    watch.disconnect();
    show(note);
  });
  watch.observe(root, { childList: true, subtree: true });
  setTimeout(() => watch.disconnect(), 5000);
}

/** A line of a file, in the file's own pane on the canvas: your place, or another file open there. */
export const lineIn = (path: string, line: number) => `[data-root="${CSS.escape(path)}"] [data-path="${CSS.escape(path)}"] [data-line][data-n="${line}"]`;
