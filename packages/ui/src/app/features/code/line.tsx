// One line of code: its numbers on both sides, whether it was added or removed, and its text in
// the colours of its language. A file can have thousands, so a line is drawn again only when what
// it shows changes, its styles are worked out once, and its text is one element of HTML made from
// it (escaped, in model/code.ts), not an element for each piece of it.
//
// Each name worth looking up carries its name, its column and the qualifier before it (data-name,
// data-col, data-q), and the line its numbers (data-o, data-n), for a lookup to start from: one
// listener on the code can find them all. A line that can be commented on has a + that shows while
// the pointer is over it (data-comment-line); one listener on the code hears it too. It is a plain
// button, not ui-sdk's, which a file of thousands of lines would pay for thousands of times.
//
// At its left is the history lane (lane.tsx), as wide as the file's code makes it: none unless the
// code shows its history.
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';
import { piecesHtml, piecesOf } from '../../../model/code.ts';
import type { Tok } from '../../../model/highlight.ts';
import type { LineRow } from '../../../model/rows.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { Lane } from './lane.tsx';
import { lane } from './lane.stylex.ts';
import { lineTokens, type FileTokens } from './rows.ts';

export interface LineProps {
  row: LineRow;
  tokens: FileTokens;
  /** A new or deleted file: one column of numbers, and every line is what it is, unmarked. */
  oneSide: boolean;
  /** Found by find in file. */
  hit: boolean;
  /** It has a + for a comment under it. */
  commentable?: boolean;
  /** The line a side trip to a place is about, marked among the lines around it. */
  place?: boolean;
  /** Its names are not links: code outside the repository. */
  quiet?: boolean;
}

export const Line = memo(function Line({ row, tokens, oneSide, hit, commentable, place, quiet }: LineProps) {
  const html = codeHtml(lineTokens(tokens, row), !quiet);
  const marked = !oneSide && row.type !== 'context';
  return (
    <div
      data-line={row.type}
      data-o={row.oldLine}
      data-n={row.newLine}
      data-hit={hit ? '' : undefined}
      {...(hit || place
        ? stylex.props(stylex.defaultMarker(), styles.line, oneSide && styles.oneSide, marked && styles[row.type as 'add' | 'remove'], place && styles.place, hit && styles.hit)
        : (oneSide ? ONE_SIDE : LINE)[marked ? row.type : 'context'])}
    >
      {commentable ? (
        <button type="button" data-comment-line="" title="Comment on this line" aria-label={row.type === 'remove' ? `Comment on removed line ${row.oldLine}` : `Comment on line ${row.newLine}`} {...COMMENT}>
          +
        </button>
      ) : null}
      <Lane old={row.oldLine} />
      {oneSide ? (
        <span {...GUTTER}>{row.newLine ?? row.oldLine}</span>
      ) : (
        <>
          <span {...GUTTER}>{row.oldLine}</span>
          <span {...GUTTER}>{row.newLine}</span>
        </>
      )}
      <span {...MARK[marked ? row.type : 'context']}>{marked ? (row.type === 'add' ? '+' : '−') : ''}</span>
      <span {...SOURCE} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
});

/** Lezer's classes, as the colours they are drawn in. When a token has several, the later wins. */
const TOKEN_KINDS: ReadonlyArray<[RegExp, keyof typeof tokenStyles]> = [
  [/\btok-(keyword|operatorKeyword|modifier|controlKeyword)\b/, 'keyword'],
  [/\btok-(string|string2|regexp|character)\b/, 'string'],
  [/\btok-(comment|lineComment|blockComment|meta|docComment)\b/, 'comment'],
  [/\btok-(number|bool|null|atom|literal|propertyName)\b/, 'number'],
  [/\btok-definition\b/, 'definition'],
  [/\btok-(typeName|className|namespace)\b/, 'typeName'],
];
const byClasses = new Map<string, string | undefined>();
function tokenClass(classes: string | undefined, name: boolean): string | undefined {
  const key = `${name ? 'name ' : ''}${classes ?? ''}`;
  let known = byClasses.get(key);
  if (known === undefined && !byClasses.has(key)) byClasses.set(key, (known = stylex.props(...TOKEN_KINDS.map(([pattern, kind]) => pattern.test(key) && tokenStyles[kind]), name && tokenStyles.name).className));
  return known;
}

/** A line's text as HTML, each piece in the colours of its language. With `names`, each name is one to look up, and looks it. */
export function codeHtml(toks: readonly Tok[], names: boolean): string {
  return piecesHtml(names ? piecesOf(toks) : toks.map((t) => (t.ident ? { ...t, ident: false } : t)), tokenClass);
}

// Room for five digits (about 0.6em each) and the space after them, on each side: 44px at the app's own
// size of code. What stands under a line is set in by the same (comments/line-comment.tsx, notes/note-card.tsx).
const styles = stylex.create({
  line: {
    display: 'grid',
    gridTemplateColumns: `${lane.width} calc(8px + 3 * ${font.codeSize}) calc(8px + 3 * ${font.codeSize}) calc(4px + ${font.codeSize}) minmax(0, 1fr)`,
    minHeight: font.codeLine,
    position: 'relative',
  },
  oneSide: { gridTemplateColumns: `${lane.width} calc(16px + 3 * ${font.codeSize}) calc(4px + ${font.codeSize}) minmax(0, 1fr)` },
  add: { backgroundColor: color.addedBackground },
  remove: { backgroundColor: color.removedBackground },
  hit: { backgroundColor: `color-mix(in srgb, ${color.warn} 28%, transparent)` },
  place: { backgroundColor: `color-mix(in srgb, ${color.accentText} 16%, transparent)`, boxShadow: `inset 3px 0 0 ${color.accentText}` },
  gutter: {
    paddingRight: 8,
    color: color.textFaint,
    textAlign: 'right',
    userSelect: 'none',
    fontVariantNumeric: 'tabular-nums',
  },
  mark: { color: color.textFaint, textAlign: 'center', userSelect: 'none' },
  added: { color: color.added },
  removed: { color: color.removed },
  source: { paddingRight: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  // Over the first column of numbers, out of the grid: shown while the pointer is over the line, or the + has the focus.
  comment: {
    position: 'absolute',
    left: `calc(${lane.width} + 3px)`,
    top: 1,
    width: 17,
    height: 17,
    borderRadius: 4,
    backgroundColor: color.accent,
    color: color.onAccent,
    fontFamily: font.ui,
    fontSize: 13,
    fontWeight: 600,
    lineHeight: '17px',
    textAlign: 'center',
    opacity: { default: 0, ':focus-visible': 1, [stylex.when.ancestor(':hover')]: 1 },
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
});

const tokenStyles = stylex.create({
  keyword: { color: color.syntaxKeyword },
  string: { color: color.syntaxString },
  comment: { color: color.syntaxComment },
  number: { color: color.syntaxNumber },
  definition: { color: color.syntaxFunction },
  typeName: { color: color.syntaxType },
  // A name to look up: clicked, it opens a side trip. The one a side trip in focus was opened for is marked (data-on).
  name: {
    cursor: 'pointer',
    backgroundColor: { default: null, ':hover': `color-mix(in srgb, ${color.accentText} 24%, transparent)`, '[data-on]': `color-mix(in srgb, ${color.accentText} 24%, transparent)` },
    textDecorationLine: { default: null, ':hover': 'underline' },
    textUnderlineOffset: 3,
  },
});

// Each line is marked, for its + to show while the pointer is over it.
const LINE = {
  context: stylex.props(stylex.defaultMarker(), styles.line),
  add: stylex.props(stylex.defaultMarker(), styles.line, styles.add),
  remove: stylex.props(stylex.defaultMarker(), styles.line, styles.remove),
};
const ONE_SIDE = {
  context: stylex.props(stylex.defaultMarker(), styles.line, styles.oneSide),
  add: stylex.props(stylex.defaultMarker(), styles.line, styles.oneSide, styles.add),
  remove: stylex.props(stylex.defaultMarker(), styles.line, styles.oneSide, styles.remove),
};
const COMMENT = stylex.props(styles.comment);
const GUTTER = stylex.props(styles.gutter);
const SOURCE = stylex.props(styles.source);
const MARK = {
  context: stylex.props(styles.mark),
  add: stylex.props(styles.mark, styles.added),
  remove: stylex.props(styles.mark, styles.removed),
};
