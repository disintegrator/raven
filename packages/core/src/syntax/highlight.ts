// Syntax colours and the names that can be looked up, from the same Lezer grammars outlines use,
// given to the page as `Tokens` (decision 0019): the page draws them and parses nothing.
import type { Parser } from '@lezer/common';
import { parser as goParser } from '@lezer/go';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { parser as jsParser } from '@lezer/javascript';
import type { Tokens } from '@raven/protocol';

const PARSERS: Record<string, Parser> = {
  go: goParser,
  typescript: jsParser.configure({ dialect: 'ts' }),
  tsx: jsParser.configure({ dialect: 'ts jsx' }),
  javascript: jsParser,
  jsx: jsParser.configure({ dialect: 'jsx' }),
};
const NAME = /^[A-Za-z_$][\w$]*$/;

// Names a lookup cannot resolve inside the repository: they belong to the language.
const GO_BUILTINS = new Set(
  'bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any comparable true false iota nil append cap clear close complex copy delete imag len make max min new panic print println real recover _'.split(' '),
);
const TS_BUILTINS = new Set(
  'string number boolean any unknown never void undefined null object symbol bigint this super true false Array ReadonlyArray Promise Record Partial Required Readonly Pick Omit Exclude Extract ReturnType Parameters Awaited Map Set WeakMap WeakSet Error Date RegExp JSON Math Object Number String Boolean Symbol console globalThis'.split(' '),
);
const BUILTINS: Record<string, Set<string>> = { go: GO_BUILTINS, typescript: TS_BUILTINS, tsx: TS_BUILTINS, javascript: TS_BUILTINS, jsx: TS_BUILTINS };
const NAME_CLASS = /tok-(variableName|typeName|propertyName|definition|className|namespace|labelName)/;

/** Past this, a text is given no colours: parsing it would hold everything else up. */
const MAX_TEXT = 1_500_000;

/** Whether text in this language is given colours. */
export const highlights = (language: string | undefined): boolean => language !== undefined && language in PARSERS;

/** The tokens of every line of a text, or nothing for a language without colours or a text too long. */
export function highlight(language: string | undefined, text: string): Tokens | undefined {
  const parser = language ? PARSERS[language] : undefined;
  if (!parser || text.length > MAX_TEXT) return undefined;
  const builtins = BUILTINS[language!] ?? new Set<string>();
  const spans: Array<[number, number, string]> = [];
  highlightTree(parser.parse(text), classHighlighter, (from, to, classes) => spans.push([from, to, classes]));
  const classes: string[] = [];
  const index = new Map<string, number>();
  const classOf = (cls: string) => index.get(cls) ?? (index.set(cls, classes.push(cls) - 1), classes.length - 1);
  const lines: number[][] = [];
  let pos = 0;
  let si = 0;
  for (const line of text.split('\n')) {
    const start = pos;
    const end = pos + line.length;
    const runs: number[] = [];
    // Where the run before ended on this line; the text up to the next run is plain.
    let cur = start;
    while (si < spans.length && spans[si]![1] <= start) si++;
    for (let k = si; k < spans.length && spans[k]![0] < end; k++) {
      const [from, to, cls] = spans[k]!;
      const a = Math.max(from, start, cur);
      const b = Math.min(to, end);
      if (b <= a) continue;
      const word = text.slice(a, b);
      const name = NAME_CLASS.test(cls) && NAME.test(word) && !builtins.has(word);
      runs.push(a - cur, b - a, classOf(cls) * 2 + (name ? 1 : 0));
      cur = b;
    }
    lines.push(runs);
    pos = end + 1;
  }
  return { classes, lines };
}
