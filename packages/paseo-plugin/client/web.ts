// The only module of this plugin that touches the DOM, and only on web (the desktop app and browsers),
// the pattern of Paseo's own markdown-panel example. The review app itself is plain DOM, in the shared
// UI package, so the same app runs in Paseo and in `paseo-review serve`.
import type { HostTheme, ReviewClient } from '@paseo-review/ui';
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

export function mountReviewOnWeb(node: unknown, client: ReviewClient, theme: HostTheme): MountedReview | null {
  if (Platform.OS !== 'web' || !node) return null;
  const { mountReview } = require('@paseo-review/ui/dom') as {
    mountReview(container: unknown, client: ReviewClient, theme: HostTheme): MountedReview;
  };
  return mountReview(node, client, theme);
}
