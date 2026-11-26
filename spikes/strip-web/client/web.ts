// The markdown-panel pattern: DOM code is required lazily and only on web, so native never
// evaluates CodeMirror. `parent` is the DOM node behind a React Native View ref on web.
import { Platform } from "react-native";
import type { StripFiles, StripOptions } from "./strip";

export interface StripHandle {
  destroy(): void;
}

export function mountStripOnView(parent: unknown, files: StripFiles, options?: StripOptions): StripHandle | null {
  if (Platform.OS !== "web" || !parent) return null;
  const { mountStrip } = require("./strip") as typeof import("./strip");
  return mountStrip(parent as HTMLElement, files, options);
}
