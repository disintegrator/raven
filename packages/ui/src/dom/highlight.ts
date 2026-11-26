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
const NAME_CLASS = /tok-(variableName|typeName|propertyName|definition|className|namespace|labelName)/;

/** Tokens for every line of a text. Unknown languages get one plain token per line. */
export function highlightLines(language: string | undefined, text: string): Tok[][] {
  const lines = text.split('\n');
  const parser = language ? PARSERS[language] : undefined;
  if (!parser || text.length > 1_500_000) return lines.map((l) => [{ text: l }]);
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
        toks.push({ text: word, cls, ...(NAME_CLASS.test(cls) && NAME.test(word) ? { ident: true } : {}) });
        cur = b;
      }
    }
    if (cur < end) toks.push({ text: text.slice(cur, end) });
    out.push(toks);
    pos = end + 1;
  }
  return out;
}
