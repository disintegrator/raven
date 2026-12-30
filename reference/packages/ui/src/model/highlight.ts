// Syntax colours and clickable names, as the engine worked them out (decision 0019): the page parses
// no code, and reads the runs `Tokens` gives into the pieces each line is drawn from.
import type { Tokens } from '@raven/protocol';

export interface Tok {
  text: string;
  cls?: string;
  /** A name worth looking up: variables, types, properties, definitions. */
  ident?: boolean;
}

/** Tokens for every line. Lines the engine gave no colours (none for the language, or more lines than it coloured) are one plain token each. */
export function tokenLines(lines: readonly string[], tokens: Tokens | undefined): Tok[][] {
  return lines.map((line, i) => {
    const runs = tokens?.lines[i];
    if (!runs?.length) return [{ text: line }];
    const toks: Tok[] = [];
    let cur = 0;
    for (let k = 0; k + 2 < runs.length; k += 3) {
      const a = cur + runs[k]!;
      const b = Math.min(a + runs[k + 1]!, line.length);
      if (b <= a) break;
      if (a > cur) toks.push({ text: line.slice(cur, a) });
      const code = runs[k + 2]!;
      const cls = tokens!.classes[code >> 1];
      toks.push({ text: line.slice(a, b), ...(cls ? { cls } : {}), ...(code & 1 ? { ident: true } : {}) });
      cur = b;
    }
    if (cur < line.length) toks.push({ text: line.slice(cur) });
    return toks;
  });
}
