// Lines of code outside the diff, in a side trip: a declaration a lookup found, a file the change
// does not touch, or the source of a name from outside the repository. Each is drawn as the code of
// the change is (features/code), with one column of numbers. Names outside the repository are not
// links (quiet), and nor are those of a declaration as a language server prints it. A note about
// one of the lines stands under the last of those it is about.
import * as stylex from '@stylexjs/stylex';
import { Fragment, useMemo } from 'react';
import type { ChangedFile, Tokens } from '@raven/protocol';
import { tokenLines } from '../../../model/highlight.ts';
import { noteLine, type NoteAt } from '../../../model/notes.ts';
import type { LineRow } from '../../../model/rows.ts';
import { codeHtml, Line } from '../code/line.tsx';
import type { FileTokens } from '../code/rows.ts';
import { NoteCard } from '../notes/note-card.tsx';
import { color, font } from '../../theme/tokens.stylex.ts';

const BY_ENDING: Record<string, string> = { go: 'go', ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mts: 'typescript', cts: 'typescript', mjs: 'javascript', cjs: 'javascript', rs: 'rust', py: 'python' };

/** The language a file is in: as the change says, else by its ending. It names where a name outside the repository comes from. */
export const languageOf = (files: readonly ChangedFile[], path: string) => files.find((f) => f.path === path)?.language ?? BY_ENDING[path.slice(path.lastIndexOf('.') + 1)];

export interface CodeLinesProps {
  path: string;
  /** Their syntax colours, as the engine gave them with the lines. */
  tokens: Tokens | undefined;
  /** The number of the first line. */
  start: number;
  lines: readonly string[];
  /** The line the lines are about, marked among them. */
  mark?: number;
  /** Names are not links. */
  quiet?: boolean;
  /** The notes about lines of the file. */
  notes?: readonly NoteAt[];
}

export function CodeLines({ path, tokens: coloured, start, lines, mark, quiet, notes }: CodeLinesProps) {
  const { rows, tokens } = useMemo(() => {
    const toks = tokenLines(lines, coloured);
    const rows: LineRow[] = lines.map((text, i) => ({ kind: 'line', type: 'context', oldLine: start + i, newLine: start + i, text }));
    // The tokens of line n are at n - 1, as they are for a whole file.
    const tokens: FileTokens = { old: [], new: [...Array.from({ length: start - 1 }, () => []), ...toks] };
    return { rows, tokens };
  }, [coloured, lines, start]);
  return (
    <div data-path={path} data-quiet={quiet ? '' : undefined} {...stylex.props(styles.code)}>
      {rows.map((row) => (
        <Fragment key={row.newLine}>
          <Line row={row} tokens={tokens} oneSide hit={false} place={row.newLine === mark} quiet={quiet} />
          {notes?.filter((n) => noteLine(n.stop) === row.newLine).map((n) => <NoteCard key={`${n.inquiry.id}:${n.stop.id}`} note={n} place="oneSide" />)}
        </Fragment>
      ))}
    </div>
  );
}

/** A declaration as a language server prints it: coloured, its names not links. */
export function Declaration({ tokens, text }: { tokens: Tokens | undefined; text: string }) {
  const html = useMemo(() => {
    const lines = text.split('\n');
    const toks = tokenLines(lines, tokens);
    return lines.map((line, i) => codeHtml(toks[i] ?? [{ text: line }], false)).join('\n');
  }, [tokens, text]);
  return <pre aria-label="Declaration" data-declaration="" dangerouslySetInnerHTML={{ __html: html }} {...stylex.props(styles.declaration)} />;
}

const styles = stylex.create({
  code: {
    overflowX: 'hidden',
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
    tabSize: 4,
  },
  declaration: {
    maxHeight: '12em',
    overflow: 'auto',
    marginBlock: '10px 0',
    paddingBlock: 6,
    paddingInline: 10,
    boxShadow: `inset 2px 0 0 ${color.accentText}`,
    backgroundColor: color.surface1,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
});
