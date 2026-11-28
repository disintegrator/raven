// Syntax colours and clickable names, from the same Lezer grammars the engine uses for outlines.
import type { Parser } from '@lezer/common';
import { parser as goParser } from '@lezer/go';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { parser as jsParser } from '@lezer/javascript';

export interface Tok {
  text: string;
  cls?: string;
  /** A name worth looking up: variables, types, properties, definitions. */
  ident?: boolean;
}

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

/** Tokens for every line of a text. Unknown languages get one plain token per line. */
export function highlightLines(language: string | undefined, text: string): Tok[][] {
  const lines = text.split('\n');
  const parser = language ? PARSERS[language] : undefined;
  if (!parser || text.length > 1_500_000) return lines.map((l) => [{ text: l }]);
  const builtins = BUILTINS[language!] ?? new Set<string>();
  const spans: Array<[number, number, string]> = [];
  highlightTree(parser.parse(text), classHighlighter, (from, to, classes) => spans.push([from, to, classes]));
  const out: Tok[][] = [];
  let pos = 0;
  let si = 0;
  for (const line of lines) {
    const start = pos;
    const end = pos + line.length;
    const toks: Tok[] = [];
    let cur = start;
    while (si < spans.length && spans[si]![1] <= start) si++;
    for (let k = si; k < spans.length && spans[k]![0] < end; k++) {
      const [from, to, cls] = spans[k]!;
      const a = Math.max(from, start, cur);
      const b = Math.min(to, end);
      if (a > cur) toks.push({ text: text.slice(cur, a) });
      if (b > a) {
        const word = text.slice(a, b);
        toks.push({ text: word, cls, ...(NAME_CLASS.test(cls) && NAME.test(word) && !builtins.has(word) ? { ident: true } : {}) });
        cur = b;
      }
    }
    if (cur < end) toks.push({ text: text.slice(cur, end) });
    out.push(toks);
    pos = end + 1;
  }
  return out;
}
