// The only module of this plugin that touches the DOM, and only on web (the desktop app and browsers),
// the pattern of Paseo's own markdown-panel example. The review app itself is in the shared UI
// package, so the same app runs in Paseo and in `raven serve`. Paseo cannot build it (decision 0015),
// so the panel mounts it as it was built ahead of time, into client/review-app.js.
import type { HostTheme, ReviewClient } from '@raven/ui';
import { Platform } from 'react-native';

export interface MountedReview {
  destroy(): void;
  setTheme(theme: HostTheme): void;
}

declare const require: (id: string) => unknown;

export interface CodeFont {
  family: string;
  size: number;
}

interface ProbeElement {
  querySelectorAll(selector: string): ArrayLike<{ textContent: string | null }>;
}
declare const getComputedStyle: (el: unknown) => { fontFamily: string; fontSize: string };
declare const MutationObserver: new (cb: () => void) => { observe(el: unknown, opts: object): void; disconnect(): void };

/**
 * Paseo keeps the user's code font in its JS theme only: no CSS variable, nothing in the plugin theme.
 * Its own code blocks carry it, so read it from a host Markdown code block rendered off screen, and
 * keep reading when Paseo re-renders that block (for example after the user changes the font).
 */
export function followCodeFont(node: unknown, probeText: string, onChange: (font: CodeFont) => void): () => void {
  if (Platform.OS !== 'web' || !node) return () => {};
  const root = node as ProbeElement;
  let last = '';
  const read = () => {
    // The deepest element holding the word: containers inherit, the text element carries Paseo's style.
    const el = Array.from(root.querySelectorAll('[data-pmono] *')).filter((e) => e.textContent?.trim() === probeText).at(-1);
    if (!el) return;
    const style = getComputedStyle(el);
    const font = { family: style.fontFamily, size: parseFloat(style.fontSize) || 12 };
    const key = `${font.family}|${font.size}`;
    if (font.family && key !== last) {
      last = key;
      onChange(font);
    }
  };
  const observer = new MutationObserver(read);
  observer.observe(node, { subtree: true, childList: true, attributes: true, characterData: true });
  read();
  return () => observer.disconnect();
}

/** What the built app's module gives a host. */
interface ReviewModule {
  mountReview(container: unknown, client: ReviewClient, theme: HostTheme): MountedReview;
}

/** Said in the panel when the app has not been built. */
export const NOT_BUILT =
  "The review app for this panel is not built. In raven's checkout, run `bun run build:paseo-app`, then `paseo plugin reload raven`.";

/**
 * The app, built ahead of time into client/review-app.js (scripts/build-paseo-app.ts; the npm package
 * has it built in). The require is guarded so that a missing file is a runtime error that says what
 * to do, and not a compile error that names a path.
 */
function mountApp(node: unknown, client: ReviewClient, theme: HostTheme): MountedReview {
  let app: ReviewModule | undefined;
  try {
    app = require('./review-app.js') as ReviewModule | undefined;
  } catch (cause) {
    throw new Error(NOT_BUILT, { cause });
  }
  // Paseo's own require may answer a module it does not have with nothing, rather than an error.
  if (typeof app?.mountReview !== 'function') throw new Error(NOT_BUILT);
  return app.mountReview(node, client, theme);
}

export function mountReviewOnWeb(node: unknown, client: ReviewClient, theme: HostTheme): MountedReview | null {
  if (Platform.OS !== 'web' || !node) return null;
  try {
    return mountApp(node, client, theme);
  } catch (error) {
    // Said where the review would be, rather than taking the panel down with it.
    const box = node as { textContent: string; style: { cssText: string } };
    box.textContent = error instanceof Error ? error.message : String(error);
    box.style.cssText += `;padding:24px;font:14px/1.5 system-ui,sans-serif;color:${theme.dark ? '#e6e6e6' : '#1a1a1a'}`;
    console.error(error);
    return null;
  }
}
