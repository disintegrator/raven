// The app's colours and fonts, as variables every part styles itself with. The values here are the
// dark theme's and the fonts of a page that names none: a host's own are set on the app's root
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
  // of inquiry; the glows are what each casts, and next to nothing on a light page.
  note: '#ff7a1a',
  noteGlow: 'rgba(255,122,26,.45)',
  step: '#2ef2ff',
  stepGlow: 'rgba(46,242,255,.55)',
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
  codeSize: '12px',
  codeLine: '19px',
});
