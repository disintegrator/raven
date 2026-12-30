// The app's colours, fonts and measures, as variables every part styles itself with. The values here are the
// dark theme's, and the fonts and measures of a page that names none: a host's own are set on the app's root
// (host.ts), where each variable is given again.
import * as stylex from '@stylexjs/stylex';

export const color = stylex.defineVars({
  // Surfaces, from the furthest back to the most raised.
  surface0: '#181B1A',
  surface1: '#1E2120',
  surface2: '#272A29',
  surface3: 'color-mix(in srgb, #272A29 82%, #fafafa)',
  text: '#fafafa',
  textMuted: '#A1A5A4',
  textFaint: 'color-mix(in srgb, #A1A5A4 62%, #181B1A)',
  line: '#252B2A',
  lineStrong: 'color-mix(in srgb, #252B2A 80%, #fafafa)',
  accent: '#20744A',
  onAccent: '#ffffff',
  // The accent where it is text or an outline: lifted towards the text colour, so that it reads.
  accentText: 'color-mix(in srgb, #20744A 50%, #fafafa)',
  ok: '#6cb17b',
  warn: '#c09664',
  bad: '#d8847b',
  // What explains the code, as against what the reviewer says about it: neon, so that it stands
  // apart from the code, the diff and the app around it. `step` is the number of a stop on a line
  // of inquiry. `noteGlow` is what a note casts, and next to nothing on a light page.
  note: '#ff7a1a',
  noteGlow: 'rgba(255,122,26,.45)',
  step: '#2ef2ff',
  added: '#4ade80',
  removed: '#ef4444',
  addedBackground: 'rgba(74,222,128,.09)',
  removedBackground: 'rgba(239,68,68,.12)',
  // Code. Paseo's default palette (GitHub's).
  syntaxKeyword: '#ff7b72',
  syntaxComment: '#8b949e',
  syntaxString: '#a5d6ff',
  syntaxNumber: '#79c0ff',
  syntaxFunction: '#d2a8ff',
  syntaxType: '#ffa657',
  shadow: '0 10px 30px rgba(0,0,0,.45)',
});

export const font = stylex.defineVars({
  // In Paseo, --paseo-ui-font is the interface font it sets on the page.
  ui: "var(--paseo-ui-font, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif)",
  mono: "SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
  // What is read, what stands beside it, and a title. Every other size of the app's text is a step from one of these.
  size: '13px',
  small: '12px',
  title: '15px',
  // Words in the code font beside others, which look larger than the interface font at the same size:
  // paths and the names of units; and counts.
  label: '11.5px',
  tiny: '11px',
  // The text of the header's buttons, of which there are many.
  dense: '13px',
  codeSize: '12px',
  codeLine: '19px',
});

// Buttons, fields and choices.
export const control = stylex.defineVars({
  height: '26px',
  smallHeight: '22px',
  // The header's buttons: as tall as others, unless the host's are tall.
  denseHeight: '26px',
  radius: '6px',
  // Inside one, before and after its words.
  padding: '10px',
  // Between two side by side.
  gap: '7px',
});

// What holds text and controls: the header, panes, sheets, notes.
export const panel = stylex.defineVars({
  radius: '0px',
  // Between its edge and what it holds.
  inset: '14px',
});
