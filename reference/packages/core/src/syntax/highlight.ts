// Syntax colours and the names that can be looked up, given to the page as `Tokens` (decision 0019):
// the page draws them and parses nothing. A language Lezer has a grammar for is parsed with it, as
// outlines are; any other is read by CodeMirror's older tokenisers (decision 0021).
import type { StreamParser } from '@codemirror/streamparser';
import { clojure } from '@codemirror/legacy-modes/mode/clojure';
import { cmake } from '@codemirror/legacy-modes/mode/cmake';
import { coffeeScript } from '@codemirror/legacy-modes/mode/coffeescript';
import { commonLisp } from '@codemirror/legacy-modes/mode/commonlisp';
import { crystal } from '@codemirror/legacy-modes/mode/crystal';
import { csharp, dart, kotlin, objectiveC, scala } from '@codemirror/legacy-modes/mode/clike';
import { less } from '@codemirror/legacy-modes/mode/css';
import { diff } from '@codemirror/legacy-modes/mode/diff';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { elm } from '@codemirror/legacy-modes/mode/elm';
import { erlang } from '@codemirror/legacy-modes/mode/erlang';
import { fortran } from '@codemirror/legacy-modes/mode/fortran';
import { gherkin } from '@codemirror/legacy-modes/mode/gherkin';
import { groovy } from '@codemirror/legacy-modes/mode/groovy';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { haxe } from '@codemirror/legacy-modes/mode/haxe';
import { jinja2 } from '@codemirror/legacy-modes/mode/jinja2';
import { julia } from '@codemirror/legacy-modes/mode/julia';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { fSharp, oCaml } from '@codemirror/legacy-modes/mode/mllike';
import { nginx } from '@codemirror/legacy-modes/mode/nginx';
import { pascal } from '@codemirror/legacy-modes/mode/pascal';
import { perl } from '@codemirror/legacy-modes/mode/perl';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { protobuf } from '@codemirror/legacy-modes/mode/protobuf';
import { pug } from '@codemirror/legacy-modes/mode/pug';
import { r } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { scheme } from '@codemirror/legacy-modes/mode/scheme';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { standardSQL } from '@codemirror/legacy-modes/mode/sql';
import { stylus } from '@codemirror/legacy-modes/mode/stylus';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { tcl } from '@codemirror/legacy-modes/mode/tcl';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { vb } from '@codemirror/legacy-modes/mode/vb';
import { verilog } from '@codemirror/legacy-modes/mode/verilog';
import { vhdl } from '@codemirror/legacy-modes/mode/vhdl';
import type { Parser } from '@lezer/common';
import { parser as cppParser } from '@lezer/cpp';
import { parser as cssParser } from '@lezer/css';
import { parser as goParser } from '@lezer/go';
import { classHighlighter, highlightTree } from '@lezer/highlight';
import { parser as htmlParser } from '@lezer/html';
import { parser as javaParser } from '@lezer/java';
import { parser as jsParser } from '@lezer/javascript';
import { parser as jsonParser } from '@lezer/json';
import { GFM, parser as markdownParser } from '@lezer/markdown';
import { parser as phpParser } from '@lezer/php';
import { parser as pythonParser } from '@lezer/python';
import { parser as rustParser } from '@lezer/rust';
import { parser as sassParser } from '@lezer/sass';
import { parser as xmlParser } from '@lezer/xml';
import { parser as yamlParser } from '@lezer/yaml';
import type { Tokens } from '@raven/protocol';
import { streamRuns, type Run } from './stream.ts';

/** The languages Lezer has a grammar for, by the names `languageOf` gives. */
const PARSERS: Record<string, Parser> = {
  go: goParser,
  typescript: jsParser.configure({ dialect: 'ts' }),
  tsx: jsParser.configure({ dialect: 'ts jsx' }),
  javascript: jsParser,
  jsx: jsParser.configure({ dialect: 'jsx' }),
  python: pythonParser,
  rust: rustParser,
  java: javaParser,
  c: cppParser,
  cpp: cppParser,
  php: phpParser,
  css: cssParser,
  scss: sassParser,
  sass: sassParser.configure({ dialect: 'indented' }),
  html: htmlParser,
  xml: xmlParser,
  json: jsonParser,
  yaml: yamlParser,
  markdown: markdownParser.configure(GFM),
};

/** The languages read by an older tokeniser, for want of a grammar. */
const STREAMS: Record<string, StreamParser<unknown>> = {
  shell, toml, dockerfile: dockerFile, ruby, kotlin, csharp, scala, dart, objectivec: objectiveC, swift,
  sql: standardSQL, protobuf, lua, perl, r, haskell, groovy, powershell: powerShell, erlang, clojure,
  julia, elm, ocaml: oCaml, fsharp: fSharp, crystal, tcl, pascal, vb, fortran, verilog, vhdl,
  coffeescript: coffeeScript, haxe, stylus, pug, jinja2, scheme, commonlisp: commonLisp, gherkin,
  properties, cmake, diff, less, nginx,
} as Record<string, StreamParser<unknown>>;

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
export const highlights = (language: string | undefined): boolean => language !== undefined && (Object.hasOwn(PARSERS, language) || Object.hasOwn(STREAMS, language));

/** The tokens of every line of a text, or nothing for a language without colours or a text too long. */
export function highlight(language: string | undefined, text: string): Tokens | undefined {
  if (!language || text.length > MAX_TEXT) return undefined;
  const parser = Object.hasOwn(PARSERS, language) ? PARSERS[language] : undefined;
  const stream = Object.hasOwn(STREAMS, language) ? STREAMS[language] : undefined;
  if (stream) return tokensOf(text, streamRuns(stream, text), undefined);
  if (!parser) return undefined;
  const spans: Array<[number, number, string]> = [];
  highlightTree(parser.parse(text), classHighlighter, (from, to, classes) => spans.push([from, to, classes]));
  // Names are marked only where a lookup can follow them.
  return tokensOf(text, spansByLine(text, spans), BUILTINS[language]);
}

/** Spans over the whole text, as runs in each line, from the start of the line. */
function spansByLine(text: string, spans: ReadonlyArray<[number, number, string]>): Run[][] {
  const out: Run[][] = [];
  let pos = 0;
  let si = 0;
  for (const line of text.split('\n')) {
    const start = pos;
    const end = pos + line.length;
    const runs: Run[] = [];
    // Where the run before ended on this line; the text up to the next run is plain.
    let cur = start;
    while (si < spans.length && spans[si]![1] <= start) si++;
    for (let k = si; k < spans.length && spans[k]![0] < end; k++) {
      const [from, to, cls] = spans[k]!;
      const a = Math.max(from, start, cur);
      const b = Math.min(to, end);
      if (b <= a) continue;
      runs.push([a - start, b - start, cls]);
      cur = b;
    }
    out.push(runs);
    pos = end + 1;
  }
  return out;
}

/** The runs of each line as `Tokens`; with `builtins`, the names that are not among them marked. */
function tokensOf(text: string, byLine: readonly Run[][], builtins: ReadonlySet<string> | undefined): Tokens {
  const classes: string[] = [];
  const index = new Map<string, number>();
  const classOf = (cls: string) => index.get(cls) ?? (index.set(cls, classes.push(cls) - 1), classes.length - 1);
  const texts = text.split('\n');
  const lines = byLine.map((runs, i) => {
    const line = texts[i] ?? '';
    const out: number[] = [];
    let cur = 0;
    for (const [a, b, cls] of runs) {
      const word = line.slice(a, b);
      const name = builtins !== undefined && NAME_CLASS.test(cls) && NAME.test(word) && !builtins.has(word);
      out.push(a - cur, b - a, classOf(cls) * 2 + (name ? 1 : 0));
      cur = b;
    }
    return out;
  });
  return { classes, lines };
}
