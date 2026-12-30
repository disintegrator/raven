// What the page around a hosted review may say of how it looks (hosted.ts): a theme, whole, and the
// files of the fonts it names, which a frame does not take over from the page around it. It is another
// program's word, so it is read value by value: a colour is a colour, a length a number, and nothing
// in them can load anything or reach further than the value it is for.
import type { HostTheme } from '@raven/ui';

type Given = Readonly<Record<string, unknown>>;
type Optional = { [K in keyof HostTheme]-?: undefined extends HostTheme[K] ? K : never }[keyof HostTheme];
type OfType<T> = { [K in keyof HostTheme]-?: NonNullable<HostTheme[K]> extends T ? K : never }[keyof HostTheme];

const COLORS = ['surface0', 'surface1', 'surface2', 'border', 'foreground', 'foregroundMuted', 'accent', 'accentForeground', 'statusSuccess', 'statusWarning', 'statusDanger'] as const satisfies ReadonlyArray<OfType<string>>;
/** The least and the most each length may be, in CSS pixels. */
const LENGTHS: Record<OfType<number>, readonly [least: number, most: number]> = {
  uiFontSize: [4, 96], smallFontSize: [4, 96], codeFontSize: [4, 96],
  codeLineHeight: [4, 160], controlHeight: [4, 160], smallControlHeight: [4, 160],
  controlRadius: [0, 96], panelRadius: [0, 96], controlGap: [0, 96], controlPadding: [0, 96], contentGap: [0, 96],
};
const COLOR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'color-mix']);

const isGiven = (value: unknown): value is Given => typeof value === 'object' && value !== null;

/** Is this a value of that property, written out: with no function but these, and nothing taken from elsewhere? */
function isCss(property: string, value: unknown, most: number, functions: ReadonlySet<string> = new Set()): value is string {
  return typeof value === 'string' && value.length <= most
    // The words that mean another element's value, or none. CSS.supports takes them, and anything with a var() in it.
    && !/[;{}\\]|\/\*|\bcurrentcolor\b|^\s*(inherit|initial|unset|revert[\w-]*)\s*$/i.test(value)
    && [...value.matchAll(/([\w-]*)\(/g)].every(([, name]) => functions.has(name!.toLowerCase()))
    && CSS.supports(property, value);
}

/** The theme a host gave, with what this page knows of it; undefined when any of that is not what it should be. */
export function themeFrom(given: unknown): HostTheme | undefined {
  if (!isGiven(given) || typeof given.dark !== 'boolean') return undefined;
  const theme: Record<string, unknown> = { dark: given.dark };
  const take = (name: keyof HostTheme, valid: boolean) => {
    if (valid) theme[name] = given[name];
    return valid;
  };
  const optional = (name: Optional, valid: (value: unknown) => boolean) => given[name] === undefined || take(name, valid(given[name]));
  const complete = COLORS.every((name) => take(name, isCss('color', given[name], 256, COLOR_FUNCTIONS)))
    && (['fontUi', 'fontMono'] as const).every((name) => optional(name, (value) => isCss('font-family', value, 512)))
    && optional('shadow', (value) => isCss('box-shadow', value, 512, COLOR_FUNCTIONS))
    && (Object.keys(LENGTHS) as Array<keyof typeof LENGTHS>).every((name) => optional(name, (value) => {
      const [least, most] = LENGTHS[name];
      return typeof value === 'number' && value >= least && value <= most;
    }));
  return complete ? theme as unknown as HostTheme : undefined;
}

const MAX_FONTS = 2;
const MAX_FONT_BYTES = 256 * 1024;

/** The weights a font file covers: "400", or the first and the last of a variable one, "200 800". */
function areWeights(value: unknown): value is string {
  const [, first, last = first] = (typeof value === 'string' && /^(\d{1,4})(?: (\d{1,4}))?$/.exec(value)) || [];
  return first !== undefined && Number(first) >= 1 && Number(first) <= Number(last) && Number(last) <= 1000;
}

/** Takes the font files a host gives into this document, as many as it may give. One that is no font leaves the next in the stack to show. */
export function fontTaker(doc: Document): (given: unknown) => void {
  let left = MAX_FONTS;
  return (given) => {
    if (!isGiven(given) || left === 0) return;
    const { family, weight, bytes } = given;
    if (typeof family !== 'string' || !/^\w[\w -]{0,63}$/.test(family) || !areWeights(weight)) return;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > MAX_FONT_BYTES) return;
    left--;
    new FontFace(family, bytes, { weight }).load().then((face) => void doc.fonts.add(face), () => {});
  };
}
