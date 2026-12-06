// Syntax colours for a language Lezer has no grammar for, from CodeMirror's older tokenisers
// (`@codemirror/legacy-modes`): each reads a text a line at a time, and names the style of each
// token. They are run here with no editor, and their style names are given as the classes Lezer's
// grammars give, so the page draws both the same way (decision 0021).
import { StringStream, type StreamParser } from '@codemirror/streamparser';

/** A style a tokeniser names, as Lezer's classes: CodeMirror 5's names and Lezer's tags both come. */
const CLASSES: Record<string, string> = {
  keyword: 'tok-keyword',
  controlKeyword: 'tok-keyword',
  operatorKeyword: 'tok-keyword',
  modifier: 'tok-keyword',
  qualifier: 'tok-keyword',
  self: 'tok-keyword',
  string: 'tok-string',
  'string-2': 'tok-string tok-string2',
  character: 'tok-string',
  regexp: 'tok-string',
  comment: 'tok-comment',
  meta: 'tok-meta',
  number: 'tok-number',
  integer: 'tok-number',
  unit: 'tok-number',
  atom: 'tok-atom',
  bool: 'tok-bool',
  def: 'tok-variableName tok-definition',
  variable: 'tok-variableName',
  variableName: 'tok-variableName',
  'variable-2': 'tok-variableName',
  'variable-3': 'tok-typeName',
  builtin: 'tok-variableName',
  type: 'tok-typeName',
  typeName: 'tok-typeName',
  className: 'tok-className',
  macroName: 'tok-macroName',
  tag: 'tok-typeName',
  property: 'tok-propertyName',
  propertyName: 'tok-propertyName',
  attribute: 'tok-propertyName',
  header: 'tok-heading',
  heading: 'tok-heading',
  strong: 'tok-strong',
  emphasis: 'tok-emphasis',
  link: 'tok-link',
  url: 'tok-url',
  operator: 'tok-operator',
  punctuation: 'tok-punctuation',
  bracket: 'tok-punctuation',
  inserted: 'tok-inserted',
  deleted: 'tok-deleted',
};

/** The classes of a style a tokeniser names: several words, each perhaps with modifiers after a dot. */
function classesOf(style: string): string | undefined {
  const out = new Set<string>();
  for (const word of style.split(' ')) {
    const [base, ...mods] = word.split('.');
    const known = base ? CLASSES[base] : undefined;
    if (!known) continue;
    for (const c of known.split(' ')) out.add(c);
    if (mods.includes('definition')) out.add('tok-definition');
    if (mods.includes('special') && base === 'string') out.add('tok-string2');
  }
  return out.size ? [...out].join(' ') : undefined;
}

/** A token's run, its start and end in its line, and its classes. */
export type Run = [number, number, string];

/**
 * The runs of every line of a text, as a tokeniser reads them. A token of no style, or of one with
 * no colour, is left plain; touching tokens of one style are one run.
 */
export function streamRuns(parser: StreamParser<unknown>, text: string): Run[][] {
  const state = parser.startState ? parser.startState(2) : {};
  const out: Run[][] = [];
  for (const line of text.split('\n')) {
    const runs: Run[] = [];
    out.push(runs);
    if (!line.length) {
      parser.blankLine?.(state, 2);
      continue;
    }
    const stream = new StringStream(line, 4, 2);
    // A tokeniser may give a token of no length while it changes its state; never many in a row.
    let still = 0;
    while (!stream.eol()) {
      stream.start = stream.pos;
      let style: string | null = null;
      try {
        style = parser.token(stream, state);
      } catch {
        return out.concat(text.split('\n').slice(out.length).map(() => []));
      }
      if (stream.pos === stream.start) {
        if (++still < 10) continue;
        stream.pos++;
      }
      still = 0;
      const classes = style ? classesOf(style) : undefined;
      if (!classes) continue;
      const last = runs[runs.length - 1];
      if (last && last[1] === stream.start && last[2] === classes) last[1] = stream.pos;
      else runs.push([stream.start, stream.pos, classes]);
    }
  }
  return out;
}
