// A host's theme, as the app's variables. They are set on the app's root element, all of them, so
// that the ones worked out from others are worked out there too: a variable set higher up does not
// follow one that is changed below it.
import type { HostTheme } from '../../client.ts';
import { color, control, font, panel } from './tokens.stylex.ts';

const px = (n: number | undefined) => (n === undefined ? undefined : `${n}px`);
/** A size a step from one the host gave, never too small to read. */
const step = (n: number | undefined, by: number) => (n === undefined ? undefined : px(Math.max(Math.min(n, 10), n + by)));
const mix = (a: string, share: number, b: string) => `color-mix(in srgb, ${a} ${share}%, ${b})`;

/** Each variable and what it is under this theme. Undefined leaves the variable as tokens.stylex.ts has it. */
function values(t: HostTheme): Array<[variable: string, value: string | undefined]> {
  return [
    [color.surface0, t.surface0],
    [color.surface1, t.surface1],
    [color.surface2, t.surface2],
    [color.surface3, mix(t.surface2, 82, t.foreground)],
    [color.text, t.foreground],
    [color.textMuted, t.foregroundMuted],
    [color.textFaint, mix(t.foregroundMuted, 62, t.surface0)],
    [color.line, t.border],
    [color.lineStrong, mix(t.border, 80, t.foreground)],
    [color.accent, t.accent],
    [color.onAccent, t.accentForeground],
    [color.accentText, mix(t.accent, 50, t.foreground)],
    [color.ok, t.statusSuccess],
    [color.warn, t.statusWarning],
    [color.bad, t.statusDanger],
    [color.note, t.dark ? '#ff7a1a' : '#c2410c'],
    [color.noteGlow, t.dark ? 'rgba(255,122,26,.45)' : 'rgba(194,65,12,.16)'],
    [color.step, t.dark ? '#2ef2ff' : '#0e7490'],
    [color.added, t.dark ? '#4ade80' : '#15803d'],
    [color.removed, t.dark ? '#ef4444' : '#b91c1c'],
    [color.addedBackground, t.dark ? 'rgba(74,222,128,.09)' : 'rgba(21,128,61,.08)'],
    [color.removedBackground, t.dark ? 'rgba(239,68,68,.12)' : 'rgba(185,28,28,.07)'],
    [color.syntaxKeyword, t.dark ? '#ff7b72' : '#cf222e'],
    [color.syntaxComment, t.dark ? '#8b949e' : '#6e7781'],
    [color.syntaxString, t.dark ? '#a5d6ff' : '#0a3069'],
    [color.syntaxNumber, t.dark ? '#79c0ff' : '#0550ae'],
    [color.syntaxFunction, t.dark ? '#d2a8ff' : '#8250df'],
    [color.syntaxType, t.dark ? '#ffa657' : '#953800'],
    [color.shadow, t.shadow ?? (t.dark ? '0 10px 30px rgba(0,0,0,.45)' : '0 10px 30px rgba(0,0,0,.16)')],
    [font.ui, t.fontUi],
    [font.mono, t.fontMono],
    [font.size, px(t.uiFontSize)],
    [font.title, step(t.uiFontSize, 2)],
    [font.small, px(t.smallFontSize)],
    [font.label, step(t.smallFontSize, -0.5)],
    [font.tiny, step(t.smallFontSize, -1)],
    [font.dense, px(t.smallFontSize)],
    [font.codeSize, px(t.codeFontSize)],
    [font.codeLine, px(t.codeLineHeight ?? (t.codeFontSize && Math.round(t.codeFontSize * 1.6)))],
    [control.height, px(t.controlHeight)],
    [control.smallHeight, px(t.smallControlHeight)],
    [control.denseHeight, px(t.smallControlHeight)],
    [control.radius, px(t.controlRadius)],
    [control.padding, px(t.controlPadding)],
    [control.gap, px(t.controlGap)],
    [panel.radius, px(t.panelRadius)],
    [panel.inset, px(t.contentGap)],
  ];
}

/** A variable is used as `var(--name)`: this is its name, to set it by. */
function nameOf(variable: string): string {
  const name = /^var\((--[\w-]+)\)$/.exec(variable)?.[1];
  if (!name) throw new Error(`not a variable of the app: ${variable}`);
  return name;
}

export function applyTheme(root: HTMLElement, theme: HostTheme): void {
  for (const [variable, value] of values(theme)) {
    if (value === undefined) root.style.removeProperty(nameOf(variable));
    else root.style.setProperty(nameOf(variable), value);
  }
}
