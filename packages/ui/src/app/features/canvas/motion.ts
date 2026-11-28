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

/** A line of a file, in the file's own pane on the canvas: your place, or another file open there. */
export const lineIn = (path: string, line: number) => `[data-root="${CSS.escape(path)}"] [data-path="${CSS.escape(path)}"] [data-line][data-n="${line}"]`;
