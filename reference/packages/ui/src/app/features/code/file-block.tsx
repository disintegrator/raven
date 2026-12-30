// A file's code: its header, then its lines as its diff or whole, with the heading of each unit
// where the unit begins and a button for each run the diff folds away. Under each line, what is
// said of it: the notes about it, the comments on it, and a comment being written. A note about the
// whole file stands above its code. The diff keeps a line a note is about in view, as it does a
// changed one (decision 0014, point 7).
//
// In the Focus view (decision 0016), each run of changed lines an agent folded away is one row that
// says how many and why, and opens in place; a fold with a note or a comment on its lines is not
// applied (model/focus.ts).
//
// While the code shows its history (the address's `history`), each line the change keeps or removes
// has the commit that last changed it in a lane at its left, and above each run of removed lines is
// said which commits wrote it. The history is read once the code is there, and when it comes the
// reader's place is kept (keep-place.ts): what is said above removed lines moves nothing in view.
// Only the lanes are drawn again then, not the lines.
import * as stylex from '@stylexjs/stylex';
import { getRouteApi } from '@tanstack/react-router';
import { memo, useCallback, useMemo, useRef, useState, type MouseEvent, type Ref } from 'react';
import type { ChangedFile, FileView, ReviewState } from '@raven/protocol';
import { walkLines } from '@raven/protocol/capture';
import { codeItems, lineAtKey, rowsBetween, windowAround, type CodeItem, type LineAt } from '../../../model/code.ts';
import { focusRows } from '../../../model/focus.ts';
import { laneCells, withOrigins, type OriginPiece } from '../../../model/history.ts';
import { notedLines, prose, type NoteAt } from '../../../model/notes.ts';
import { decisionInWords, fileName, folderOf } from '../../../model/outline.ts';
import { foldRows, type FoldRow, type GapRow, type LineRow } from '../../../model/rows.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { blameQuery } from '../../data/queries.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { Composer } from '../comments/composer.tsx';
import { LineComment } from '../comments/line-comment.tsx';
import { useFoldsOf } from '../focus/focus.ts';
import { NoteCard } from '../notes/note-card.tsx';
import { useNotesOf } from '../notes/notes.ts';
import { keepPlace, type LinePlace } from './keep-place.ts';
import { LaneContext } from './lane.tsx';
import { lane } from './lane.stylex.ts';
import { Line } from './line.tsx';
import { useMarkViewed } from './marks.ts';
import { rowsOf, tokensOf, type FileTokens } from './rows.ts';
import { UnitHead } from './unit-head.tsx';
import { ViewedButton } from './viewed-button.tsx';

export interface FileBlockProps {
  file: ChangedFile;
  view: FileView;
  /** Every line, and not only the diff. */
  whole: boolean;
  /** The Focus view: what an agent folded away is one row a run. */
  focus?: boolean;
  /** The key of the unit in focus. */
  unit: string | undefined;
  /** The line find in file is on. */
  hit: LineRow | undefined;
  /** A folded run was asked for: the file is to be shown whole, with that run's first line where its button was. Kept the same from one drawing to the next. */
  onUnfold: (at: LinePlace) => void;
  /** Its lines can be commented on, and its comments are shown under them: the reviewer's place. True when not given. */
  commentable?: boolean;
  /**
   * Only some lines: a side trip to a place in the file. With `end`, a pane of a walk: from a little
   * before `line` to a little after `end`; without, the lines around `line`. Its units are not
   * headed, nor is the file marked as viewed from there.
   */
  around?: { line: number; end?: number | undefined };
  /** Which notes about the file it shows: all of them when not given. */
  only?: (note: NoteAt) => boolean;
}

const NO_UNITS: never[] = [];
const route = getRouteApi('/');

export function FileBlock({ file, view, whole, focus = false, unit, hit, onUnfold, commentable = true, around, only }: FileBlockProps) {
  const { client, queryClient } = useReviewContext();
  const { change, review } = useChange();
  const history = route.useSearch({ select: (s) => s.history });
  // Only a file that was there at the merge base has a history to show.
  const blamed = !!file.oldBlob && !file.binary;
  const [blame, setBlame] = useState(() => queryClient.getQueryData(blameQuery(client, change.id, view.path).queryKey));
  // The history is read when the code arrives, or when it is asked for after. A history that cannot
  // be read is not shown: it only adds to the code.
  const wanted = history && blamed && !blame;
  const readHistory = useCallback(
    (el: HTMLElement | null) => {
      if (!el || !wanted) return;
      let gone = false;
      queryClient.fetchQuery(blameQuery(client, change.id, view.path)).then(
        (got) => {
          if (!gone) keepPlace(el.closest<HTMLElement>('[data-scroller]'), () => setBlame(got));
        },
        () => {},
      );
      return () => {
        gone = true;
      };
    },
    [wanted, queryClient, client, change.id, view.path],
  );
  const { mutateAsync } = useMarkViewed();
  const mark = useCallback((keys: string[], viewed: boolean) => mutateAsync({ keys, viewed }), [mutateAsync]);
  const every = useNotesOf(view.path);
  const notes = useMemo(() => (only ? every.filter(only) : every), [every, only]);
  const comments = useMemo(() => (commentable ? review.comments.filter((c) => c.anchor.path === view.path) : []), [commentable, review.comments, view.path]);
  // The lines a comment is being written under.
  const [composing, setComposing] = useState<readonly LineAt[]>([]);
  const { all, diff } = rowsOf(view);
  const noted = useMemo(() => notedLines(notes), [notes]);
  const folded = useMemo(() => (noted ? foldRows(all, 3, noted) : diff), [all, diff, noted]);
  // The folds opened here, by their ids: each shows its lines again, where its row was.
  const agentFolds = useFoldsOf(view.path);
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(() => new Set());
  const openFold = useCallback((ids: readonly string[]) => setOpenFolds((now) => new Set([...now, ...ids])), []);
  const focused = useMemo(() => (focus && agentFolds.length ? focusRows(all, agentFolds, openFolds, 3, noted) : undefined), [focus, agentFolds, all, openFolds, noted]);
  const aroundLine = around?.line;
  const aroundEnd = around?.end;
  const rows = useMemo(() => {
    if (aroundLine === undefined) return whole ? all : (focused ?? folded);
    if (aroundEnd === undefined) return windowAround(all, aroundLine);
    const lines = walkLines(aroundLine, aroundEnd);
    return rowsBetween(all, lines.start, lines.end);
  }, [aroundLine, aroundEnd, all, whole, focused, folded]);
  const units = around !== undefined ? NO_UNITS : view.segments;
  const said = useMemo(() => codeItems(rows, units, file.status, { comments, notes, composing }), [rows, units, file.status, comments, notes, composing]);
  const items = useMemo(() => (history && blame ? withOrigins(said, blame) : said), [history, blame, said]);
  const lanes = useMemo(() => (blame ? laneCells(rows, blame) : undefined), [rows, blame]);
  const aboutFile = notes.filter((n) => n.stop.line === undefined);
  const tokens = tokensOf(view);
  const keys = view.segments.map((s) => s.key);
  const allViewed = keys.length > 0 && keys.every((k) => review.viewed[k] === 'viewed');
  const oneSide = file.status === 'added' || file.status === 'deleted';

  // The unit in focus is scrolled to when it is drawn: at once as the file opens, smoothly once it is open.
  const open = useRef(false);
  const opened = useCallback((el: HTMLElement | null) => {
    if (el) queueMicrotask(() => (open.current = true));
  }, []);
  const arrive = useCallback((el: HTMLElement | null) => {
    el?.scrollIntoView({ block: 'start', behavior: open.current ? 'smooth' : 'auto' });
  }, []);

  // A line's +: a comment is begun under it, or the one begun there already takes the focus.
  const comment = (e: MouseEvent<HTMLElement>) => {
    const line = (e.target as HTMLElement).closest('[data-comment-line]')?.closest<HTMLElement>('[data-line]');
    if (!line) return;
    const at: LineAt = line.dataset.line === 'remove' ? { side: 'old', line: Number(line.dataset.o) } : { side: 'new', line: Number(line.dataset.n) };
    const begun = e.currentTarget.querySelector<HTMLElement>(`[data-composer="${lineAtKey(at)}"] textarea`);
    if (begun) begun.focus();
    else setComposing((list) => [...list, at]);
  };
  const endComposing = useCallback((at: LineAt) => setComposing((list) => list.filter((c) => lineAtKey(c) !== lineAtKey(at))), []);

  return (
    <section ref={opened} data-path={view.path} {...stylex.props(styles.block)}>
      <div data-file-head="" {...stylex.props(styles.head)}>
        <span title={view.path} {...stylex.props(styles.path)}>
          <span {...stylex.props(styles.folder)}>{folderOf(view.path)}</span>
          <b {...stylex.props(styles.name)}>{fileName(view.path)}</b>
        </span>
        {file.status === 'added' ? <Tag>new file</Tag> : file.status === 'deleted' ? <Tag tone="bad">deleted</Tag> : file.oldPath ? <Tag>renamed from {fileName(file.oldPath)}</Tag> : null}
        {file.generated ? (
          <Tag tone="generated" title={decisionInWords(file.decidedBy)}>
            {file.disposition === 'shown' ? 'generated, shown by rule' : 'generated'}
          </Tag>
        ) : null}
        <span {...stylex.props(styles.grow)} />
        <span {...stylex.props(styles.code, styles.added)}>+{file.additions}</span>
        {file.deletions ? <span {...stylex.props(styles.code, styles.removed)}>−{file.deletions}</span> : null}
        {keys.length && around === undefined ? <ViewedButton viewed={allViewed} label="Mark file viewed" title="Mark this file as viewed (v)" onClick={() => mark(keys, !allViewed)} /> : null}
      </div>
      {view.oldText === undefined && view.newText === undefined ? (
        <div {...stylex.props(styles.more)}>{file.binary ? 'Binary file.' : 'This file is too large to show.'}</div>
      ) : (
        <>
          {aboutFile.map((note) => (
            <NoteCard key={`${note.inquiry.id}:${note.stop.id}`} note={note} place="file" />
          ))}
          <div ref={readHistory} onClick={commentable ? comment : undefined} data-history={history && blamed ? '' : undefined} {...stylex.props(styles.lines, history && blamed && styles.blamed, file.status === 'added' && styles.isNew, file.status === 'deleted' && styles.isGone)}>
            <LaneContext.Provider value={lanes}>
              <Lines
                items={items}
                tokens={tokens}
                oneSide={oneSide}
                hit={hit}
                unit={unit}
                viewed={review.viewed}
                mark={mark}
                arrive={arrive}
                onUnfold={onUnfold}
                onOpenFold={openFold}
                path={view.path}
                commentable={commentable}
                onComposed={endComposing}
              />
            </LaneContext.Provider>
          </div>
        </>
      )}
    </section>
  );
}

interface LinesProps {
  items: CodeItem[];
  tokens: FileTokens;
  oneSide: boolean;
  hit: LineRow | undefined;
  unit: string | undefined;
  viewed: ReviewState['viewed'];
  mark: (keys: string[], viewed: boolean) => Promise<unknown>;
  arrive: Ref<HTMLDivElement>;
  onUnfold: (at: LinePlace) => void;
  onOpenFold: (ids: readonly string[]) => void;
  path: string;
  commentable: boolean;
  onComposed: (at: LineAt) => void;
}

// Drawn again only when something it shows changes: not each time the address does, which for a
// long file would walk thousands of lines to find that none of them changed.
// What is said under a line changes the items, not the lines: each line is the same row as before,
// and is not drawn again.
const Lines = memo(function Lines({ items, tokens, oneSide, hit, unit, viewed, mark, arrive, onUnfold, onOpenFold, path, commentable, onComposed }: LinesProps) {
  return items.map((item) => {
    switch (item.kind) {
      case 'line':
        return <Line key={item.key} row={item.row} tokens={tokens} oneSide={oneSide} hit={item.row === hit} commentable={commentable} />;
      case 'unit':
        return <UnitHead key={item.key} unit={item.unit} state={viewed[item.unit.key]} current={item.unit.key === unit} arrive={item.unit.key === unit ? arrive : undefined} mark={mark} />;
      case 'gap':
        return <Gap key={item.key} row={item.row} onUnfold={onUnfold} />;
      case 'fold':
        return <Fold key={item.key} row={item.row} onOpen={onOpenFold} />;
      case 'composer':
        return <Composer key={item.key} path={path} at={item.at} oneSide={oneSide} onDone={onComposed} />;
      case 'note':
        return <NoteCard key={item.key} note={item.note} place={oneSide ? 'oneSide' : 'line'} />;
      case 'comment':
        return <LineComment key={item.key} comment={item.comment} oneSide={oneSide} />;
      case 'origin':
        return <Origin key={item.key} pieces={item.pieces} />;
    }
  });
});

/**
 * Above a run of removed lines: the commits that wrote it, each to open from the pane (data-sha,
 * heard by the canvas). A file can have hundreds of runs, so a commit is a plain button with the
 * look of a link, not ui-sdk's.
 */
function Origin({ pieces }: { pieces: readonly OriginPiece[] }) {
  return (
    <div data-origin="" {...ORIGIN}>
      {pieces.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <button key={i} type="button" data-sha={p.sha} data-commit={p.name} {...COMMIT}>
            {p.name}
          </button>
        ),
      )}
    </div>
  );
}

function Gap({ row, onUnfold }: { row: GapRow; onUnfold: (at: LinePlace) => void }) {
  return (
    <Button
      look="link"
      title="Shows the whole file"
      data-gap=""
      onClick={(e: MouseEvent<HTMLElement>) => onUnfold({ o: row.oldStart, n: row.newStart, y: e.currentTarget.getBoundingClientRect().top })}
      style={styles.gap}
    >
      Show {row.count} unchanged lines
    </Button>
  );
}

/**
 * A run of changed lines an agent folded away: how many, on which side, and why, in the agent's
 * words with `names` set as code. Pressed, it opens where it stands. Never counted as read.
 */
function Fold({ row, onOpen }: { row: FoldRow; onOpen: (ids: readonly string[]) => void }) {
  const { fold, added, removed } = row;
  const lines = (n: number, kind: string) => `${n} ${kind} line${n === 1 ? '' : 's'}`;
  const what = added && removed ? lines(added + removed, 'changed') : added ? lines(added, 'added') : lines(removed, 'removed');
  return (
    <Button look="link" title="Show the folded lines" aria-label={`Show ${what}, folded by an agent: ${fold.why}`} data-fold={row.ids.join(' ')} onClick={() => onOpen(row.ids)} style={[styles.fold, added && removed ? styles.foldBoth : removed ? styles.foldOld : styles.foldNew]}>
      <span {...stylex.props(styles.foldMark)}>⋯</span>
      <span {...stylex.props(styles.foldWhat)}>{`${what} folded:`}</span>
      <span {...stylex.props(styles.foldWhy)}>
        {prose(fold.why)
          .flat()
          .map((piece, i) =>
            piece.code ? (
              <code key={i} {...stylex.props(styles.foldCode)}>
                {piece.text}
              </code>
            ) : (
              piece.text
            ),
          )}
      </span>
    </Button>
  );
}

const styles = stylex.create({
  fold: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
    width: '100%',
    paddingBlock: 4,
    paddingInline: '22px 12px',
    borderTopWidth: 1,
    borderTopStyle: 'dashed',
    borderTopColor: color.lineStrong,
    borderBottomWidth: 1,
    borderBottomStyle: 'dashed',
    borderBottomColor: color.lineStrong,
    borderRadius: 0,
    color: color.textMuted,
    textDecorationLine: 'none',
    fontFamily: font.ui,
    fontSize: font.small,
    lineHeight: 1.45,
    textAlign: 'start',
    whiteSpace: 'normal',
  },
  foldNew: { backgroundColor: { default: `color-mix(in srgb, ${color.added} 5%, ${color.surface1})`, ':hover': `color-mix(in srgb, ${color.added} 10%, ${color.surface1})` } },
  foldBoth: { backgroundColor: { default: color.surface1, ':hover': color.surface2 } },
  foldOld: { backgroundColor: { default: `color-mix(in srgb, ${color.removed} 5%, ${color.surface1})`, ':hover': `color-mix(in srgb, ${color.removed} 10%, ${color.surface1})` } },
  foldMark: { flexShrink: 0, color: color.text, fontFamily: font.mono, fontWeight: 700 },
  foldWhat: { flexShrink: 0, color: color.text, fontWeight: 600 },
  foldWhy: { minWidth: 0 },
  foldCode: { paddingInline: 3, backgroundColor: color.surface2, fontFamily: font.mono, fontSize: '0.92em' },
  block: {
    // Code is not wrapped finer than this: a narrower pane scrolls across instead. Room for the
    // history lane when it is shown (blamed), the line numbers, and 64 columns of code (a monospaced
    // column is about 0.6em).
    minWidth: `calc(58px + 20px + 7 * ${font.codeSize} + 64 * 0.6 * ${font.codeSize})`,
    marginBottom: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    backgroundColor: color.surface0,
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minHeight: 34,
    paddingBlock: 5,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.line,
    backgroundColor: color.surface0,
    // It stays at the top of the view over the code. The pane's padding is above it.
    position: 'sticky',
    top: -12,
    zIndex: 2,
  },
  path: {
    display: 'flex',
    minWidth: 0,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    whiteSpace: 'nowrap',
  },
  folder: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    color: color.textFaint,
  },
  name: { flexGrow: 0, flexShrink: 0 },
  grow: { flexGrow: 1 },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  added: { color: color.added },
  removed: { color: color.removed },
  more: {
    paddingBlock: 6,
    paddingInline: 12,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    color: color.textMuted,
    fontSize: font.small,
  },
  lines: {
    overflowX: 'hidden',
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
    tabSize: 4,
  },
  // The history lane takes its width: the commit's name, or the start of it.
  // The history lane's width: the block's minWidth makes room for it.
  blamed: { [lane.width]: '58px' },
  origin: {
    paddingBlock: 4,
    paddingInline: `calc(${lane.width} + 12px) 12px`,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    backgroundColor: `color-mix(in srgb, ${color.removed} 7%, ${color.surface0})`,
    color: color.textMuted,
    fontFamily: font.ui,
    fontSize: font.small,
    lineHeight: 1.5,
    whiteSpace: 'normal',
  },
  commit: {
    color: color.accentText,
    textDecorationLine: 'underline',
    textUnderlineOffset: 2,
    cursor: 'pointer',
    borderRadius: 4,
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  isNew: { boxShadow: `inset 3px 0 0 color-mix(in srgb, ${color.added} 55%, transparent)` },
  isGone: { boxShadow: `inset 3px 0 0 color-mix(in srgb, ${color.removed} 55%, transparent)` },
  gap: {
    display: 'block',
    width: '100%',
    paddingBlock: 4,
    paddingInline: '72px 12px',
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    borderRadius: 0,
    backgroundColor: color.surface1,
    fontFamily: font.ui,
    fontSize: font.small,
    lineHeight: 1.45,
    textAlign: 'start',
  },
});

const ORIGIN = stylex.props(styles.origin);
const COMMIT = stylex.props(styles.commit);
