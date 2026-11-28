// The review app as Paseo's panel mounts it. Paseo compiles a plugin itself, with esbuild,
// and can run none of what the app is built from (the router's, StyleX's and Redact's Vite
// plugins), so this entry is built ahead of time into client/review-app.js
// (scripts/build-paseo-app.ts): one ES module that exports mountReview and imports nothing. Redact
// is inside it, so the app shares no React with Paseo's.
//
// Paseo's address is Paseo's: the app keeps its place in memory.
import type { HostTheme, ReviewClient } from '@raven/ui';
import { mountReview as mountApp, type ReviewApp } from '@raven/ui/app';

export function mountReview(container: HTMLElement, client: ReviewClient, theme: HostTheme): ReviewApp {
  return mountApp(container, client, theme, { place: 'memory' });
}
