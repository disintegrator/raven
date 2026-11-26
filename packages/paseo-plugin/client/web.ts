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

export function mountReviewOnWeb(node: unknown, client: ReviewClient, theme: HostTheme): MountedReview | null {
  if (Platform.OS !== 'web' || !node) return null;
  const { mountReview } = require('@paseo-review/ui/dom') as {
    mountReview(container: unknown, client: ReviewClient, theme: HostTheme): MountedReview;
  };
  return mountReview(node, client, theme);
}
