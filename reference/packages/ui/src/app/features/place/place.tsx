// A file open on the canvas: the root of its tree of side trips. The one the address names is your
// place, where the reviewer is: its code in Focus (its changes, with what an agent folded away as
// one row each), as its diff, or whole; the way to find in it, and the way on to the next file. The
// view the reviewer chose is in the address (focus/focus.ts); what was unfolded in a file, and find,
// are its pane's own, and stay with it while another file is your place.
import * as stylex from '@stylexjs/stylex';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useHotkey } from '@tanstack/react-hotkeys';
import { getRouteApi } from '@tanstack/react-router';
import { memo, Suspense, useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { ChangedFile, PaneTarget, ShownAs } from '@raven/protocol';
import { findHits, foldsIn, stepHit } from '../../../model/code.ts';
import { notedLines } from '../../../model/notes.ts';
import { foldRows } from '../../../model/rows.ts';
import { fileName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange, useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { fileQuery } from '../../data/queries.ts';
import { appHotkeys } from '../../hotkeys.ts';
import { usePending } from '../../lib/pending.ts';
import { color, control, font } from '../../theme/tokens.stylex.ts';
import { Forks } from '../canvas/forks.tsx';
import { useMarkNames } from '../canvas/marked.ts';
import { PaneFrame } from '../canvas/pane-frame.tsx';
import { WidthChoice } from '../canvas/width-choice.tsx';
import { FileBlock } from '../code/file-block.tsx';
import { FindBar } from '../code/find-bar.tsx';
import { keepPlace, type LinePlace } from '../code/keep-place.ts';
import { useMarkViewed } from '../code/marks.ts';
import { rowsOf } from '../code/rows.ts';
import { useFocusRecord, useFoldsOf, useShownAs } from '../focus/focus.ts';
import { useNotesOf } from '../notes/notes.ts';
import { useFind } from './find.tsx';

const route = getRouteApi('/');

const SHOWN = [
  { value: 'focus', label: 'Focus', hint: 'The changed lines, with what an agent folded away shown as one row each' },
  { value: 'diff', label: 'Diff', hint: 'Every changed line, with the lines around them' },
  { value: 'file', label: 'File', hint: 'The whole file, with the changed lines marked in it (f)' },
] as const;

export interface RootPaneProps {
  path: string;
  /** Your place: the file the address names. */
  current: boolean;
  focused: boolean;
  width: number;
  /** More than one pane beside the outline: a pane's width is a choice. */
  widths: boolean;
  /** How many lines of inquiry start here. */
  forks: number;
  /** What the pane in focus shows, when it was opened from this one. */
  marked: PaneTarget | undefined;
  map: number | undefined;
  /** A lane's height. */
  height: number;
}

/** Drawn again only when what it is given changes: the canvas moves its wrapper, not the pane. */
export const RootPane = memo(function RootPane({ path, current, focused, width, widths, forks, marked, map, height }: RootPaneProps) {
  const { host, canvas } = useReviewContext();
  const { order, unitsByPath } = useOutline();
  const { unit, mode } = route.useSearch();
  const view = useShownAs();
  const { view: opensIn } = useFocusRecord();
  const navigate = route.useNavigate();
  const file = order.find((f) => f.path === path);
  const units = unitsByPath.get(path) ?? [];
  const marking = useMarkViewed();
  const scroller = useRef<HTMLDivElement>(null);
  const find = useFind(path);
  const mark = useMarkNames(marked);
  const body = useCallback(
    (el: HTMLDivElement | null) => {
      scroller.current = el;
      mark(el);
    },
    [mark],
  );
  // Shows every line for now, whatever the address says: a folded run was opened, or find went into one.
  // Kept with the canvas, for the file's next pane: a root that another file takes over is drawn afresh.
  const [unfolded, unfold_] = useState(() => canvas.isUnfolded(path));
  const setUnfolded = useCallback(
    (on: boolean) => {
      canvas.setUnfolded(path, on);
      unfold_(on);
    },
    [canvas, path],
  );
  const [shown, choose] = usePending<ShownAs>(view, (next) => navigate({ search: (s) => ({ ...s, view: next }) }));
  const whole = shown === 'file' || unfolded;
  const focus = shown === 'focus' && !whole;
  const name = fileName(path);

  const step = (by: number) => {
    const at = order.findIndex((f) => f.path === path);
    const next = order[Math.max(0, Math.min(order.length - 1, at + by))];
    if (next && next.path !== path) void navigate({ search: (s) => ({ ...s, tree: undefined, file: next.path, unit: undefined }) });
  };
  const markFile = async () => {
    if (units.length) await marking.mutateAsync({ keys: units.map((u) => u.key), viewed: true });
  };
  /** Shows the file in a view: the choice is what every file shows from now on. */
  const show = (next: ShownAs) =>
    keepPlace(scroller.current, () => {
      choose(next);
      if (next !== 'file') setUnfolded(false);
    });
  /** f: the whole file, and back to the view the review opens in (Focus, when that is the whole file too). */
  const showWhole = (next: boolean) => show(next ? 'file' : opensIn.shown === 'file' ? 'focus' : opensIn.shown);
  const unfold = useCallback(
    (at: LinePlace) => {
      keepPlace(scroller.current, () => setUnfolded(true), at);
      // The button pressed is gone, and the focus with it: the review takes it back, so the keys go on working.
      host.focus({ preventScroll: true });
    },
    [host, setUnfolded],
  );
  const { close: endFind, field: findField } = find;
  const closeFind = useCallback(() => {
    endFind();
    host.focus({ preventScroll: true });
  }, [host, endFind]);
  const findWhole = useCallback(() => setUnfolded(true), [setUnfolded]);

  // The keys act on your place, wherever the focus is on the canvas.
  useHotkey(appHotkeys['file.viewed'], () => void markFile(), { enabled: current });
  useHotkey(appHotkeys['file.whole'], () => showWhole(!whole), { enabled: current && !!file });
  useHotkey(appHotkeys['file.find'], find.show, { enabled: current && !!file });

  const i = order.findIndex((f) => f.path === path);
  return (
    <PaneFrame
      id="home"
      tree={path}
      current={current}
      name={current ? `${path}, the file that is open` : `${path}, a file open on the canvas`}
      label={name}
      focused={focused}
      map={map}
      height={height}
      head={
        <>
          {current ? <Tag tone="good">your place</Tag> : <Tag>file</Tag>}
          <h2 title={path} {...stylex.props(styles.title)}>
            {name}
          </h2>
          <Forks n={forks} of={name} />
          <span {...stylex.props(styles.grow)} />
          {file ? (
            <Suspense fallback={<ShownChoice of={name} current={current} shown={whole ? 'file' : shown} same={false} onChoose={show} />}>
              <ShownChoiceOf file={file} current={current} shown={whole ? 'file' : shown} onChoose={show} />
            </Suspense>
          ) : null}
          {widths ? <WidthChoice of={name} width={width} onChoose={(w) => canvas.setWidth(`root:${path}`, w)} /> : null}
        </>
      }
    >
      {/* A file opened starts at its top. */}
      <div
        key={path}
        ref={body}
        data-scroller=""
        data-place-body=""
        {...stylex.props(styles.body)}
      >
        {file ? (
          <>
            <div {...stylex.props(styles.crumb)}>{`File ${i + 1} of ${order.length}${mode === 'outline' ? ', in outline order' : ', in path order'}`}</div>
            <CodeArea
              file={file}
              whole={whole}
              focus={focus}
              unit={current ? unit : undefined}
              finding={current && find.open}
              findField={findField}
              scroller={scroller}
              onCloseFind={closeFind}
              onUnfold={unfold}
              onFindWhole={findWhole}
            />
            {/* The way on is your place's: a file open beside it is gone on from once it is your place. */}
            {current ? (
              <div {...stylex.props(styles.foot)}>
                <Button onClick={() => step(-1)}>Previous</Button>
                <Button
                  look="primary"
                  style={styles.long}
                  onClick={async () => {
                    await markFile();
                    step(1);
                  }}
                >
                  Mark viewed and continue
                </Button>
                <Button onClick={() => step(1)}>Next</Button>
                <span {...stylex.props(styles.hint)}>j and k move, v marks, h and l walk the trail</span>
              </div>
            ) : null}
          </>
        ) : (
          <p {...stylex.props(styles.notice)}>This file is no longer shown in the review.</p>
        )}
      </div>
    </PaneFrame>
  );
});

/** Shown in place of the canvas when there is no file to show: the change has none, or the rules skip them all. */
export function NoFile() {
  const { change } = useChange();
  return (
    <section aria-label="Your place" {...stylex.props(styles.empty)}>
      <p {...stylex.props(styles.notice)}>{change.skipped.files ? 'No file of this change is shown. The rules skip all of them.' : 'No changes to review.'}</p>
    </section>
  );
}

/** Shown in place of the canvas when every tree has been closed (decision 0023). */
export function NothingOpen() {
  return (
    <section aria-label="Your place" data-nothing-open="" {...stylex.props(styles.empty)}>
      <p {...stylex.props(styles.notice)}>Nothing is open. Choose a file or a line of inquiry in the outline.</p>
    </section>
  );
}

interface ShownProps {
  current: boolean;
  shown: ShownAs;
  onChoose: (shown: ShownAs) => void;
}

/**
 * Focus | Diff | File, for a file whose code has come. Where an agent folded nothing in it and the
 * diff folds nothing, the three are the same. What the diff folds is counted as the file's code
 * folds it, with the lines notes are about kept in view.
 */
function ShownChoiceOf({ file, ...rest }: ShownProps & { file: ChangedFile }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const { data: view } = useSuspenseQuery(fileQuery(client, change.id, file.path));
  const notes = useNotesOf(file.path);
  const focused = useFoldsOf(file.path);
  const { all, folds } = rowsOf(view);
  const same = useMemo(() => {
    const noted = notedLines(notes);
    return focused.length === 0 && (noted ? foldsIn(foldRows(all, 3, noted)) : folds) === 0;
  }, [all, folds, notes, focused]);
  return <ShownChoice of={fileName(file.path)} same={same} {...rest} />;
}

function ShownChoice({ of, current, shown, same, onChoose }: ShownProps & { of: string; same: boolean }) {
  // Your place's is the one a test or an agent looks for; another file open on the canvas names its own.
  const label = current ? 'How much of the file is shown' : `How much of ${of} is shown`;
  return (
    <span data-shown-same={same ? '' : undefined} title={same ? 'Nothing of this file is folded: every view shows the same' : undefined} {...stylex.props(same && styles.same)}>
      <Segmented<ShownAs> label={label} size="small" value={shown} onChange={onChoose} choices={SHOWN} />
    </span>
  );
}

interface CodeProps {
  file: ChangedFile;
  whole: boolean;
  /** What an agent folded away is shown as one row a run. */
  focus: boolean;
  unit: string | undefined;
  finding: boolean;
  findField: (el: HTMLInputElement | null) => void;
  scroller: RefObject<HTMLDivElement | null>;
  onCloseFind: () => void;
  onUnfold: (at: LinePlace) => void;
  /** Find went to a line: the file shows whole, so that every line found is there. */
  onFindWhole: () => void;
}

/**
 * The file's code, waited for while the host reads it. Drawn again only when what it is given
 * changes: a boundary that waits is costly to draw again while the address changes, as it is then
 * made ready to go back to what it showed before.
 */
const CodeArea = memo(function CodeArea(props: CodeProps) {
  return (
    <Suspense fallback={<p {...stylex.props(styles.notice)}>Loading…</p>}>
      <Code {...props} />
    </Suspense>
  );
});

/** The file's code, once the host has given it, with find in it. */
function Code({ file, whole, focus, unit, finding, findField, scroller, onCloseFind, onUnfold, onFindWhole }: CodeProps) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const { data: view } = useSuspenseQuery(fileQuery(client, change.id, file.path));
  const { all } = rowsOf(view);
  const [found, setFound] = useState({ query: '', at: -1 });
  const hits = useMemo(() => findHits(all, found.query), [all, found.query]);
  const at = Math.min(found.at, hits.length - 1);
  const hit = at >= 0 ? all[hits[at]!] : undefined;

  const find = (query: string, by: 1 | -1) => {
    const same = query === found.query;
    const list = same ? hits : findHits(all, query);
    if (!list.length) return setFound({ query, at: -1 });
    flushSync(() => {
      setFound({ query, at: stepHit(same ? at : -1, by, list.length) });
      onFindWhole();
    });
    scroller.current?.querySelector('[data-hit]')?.scrollIntoView({ block: 'center' });
  };

  return (
    <>
      {finding ? <FindBar query={found.query} at={at} hits={hits.length} field={findField} onFind={find} onClose={onCloseFind} /> : null}
      <FileBlock file={file} view={view} whole={whole} focus={focus} unit={unit} hit={hit} onUnfold={onUnfold} />
    </>
  );
}

// In a pane beside a conversation: buttons past its edge could not be reached.
const NARROW = '@container (max-width: 600px)';

const styles = stylex.create({
  // Where the head may wrap, its name asks for little room, and takes what is left.
  title: {
    flexGrow: { default: 0, [NARROW]: 1 },
    flexBasis: { default: 'auto', [NARROW]: 48 },
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: font.mono,
    fontSize: font.codeSize,
    fontWeight: 600,
  },
  grow: { flexGrow: { default: 1, [NARROW]: 0 } },
  same: { opacity: 0.6 },
  body: {
    position: 'relative',
    flexGrow: 1,
    minHeight: 0,
    overflow: 'auto',
    overscrollBehaviorY: 'contain',
    // The place is kept by the app when the code is drawn again (keep-place.ts), not by the browser's guess.
    overflowAnchor: 'none',
    // The code runs to the pane's edges: only the lines of text above and below it are set in.
    paddingBlock: '12px 80px',
  },
  crumb: { marginBottom: 6, paddingInline: 12, color: color.textMuted, fontSize: font.small },
  foot: { display: 'flex', flexWrap: { default: 'nowrap', [NARROW]: 'wrap' }, gap: `calc(${control.gap} + 1px)`, marginTop: 7, paddingInline: 12 },
  // Wider than a narrow pane when the text is large: it then takes two lines.
  long: { flexShrink: { default: 0, [NARROW]: 1 }, height: { default: control.height, [NARROW]: 'auto' }, minHeight: control.height, whiteSpace: { default: 'nowrap', [NARROW]: 'normal' } },
  hint: { alignSelf: 'center', color: color.textMuted },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 1,
    minWidth: 0,
    backgroundColor: color.surface1,
  },
  notice: {
    paddingBlock: 40,
    paddingInline: 20,
    color: color.textMuted,
    lineHeight: 1.6,
    textAlign: 'center',
  },
});
