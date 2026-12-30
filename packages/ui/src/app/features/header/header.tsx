// The review's header: what is being reviewed, how its files are listed, whether the code shows its
// history, find in the open file, and how far the review has come.
import * as stylex from '@stylexjs/stylex';
import { useHotkey } from '@tanstack/react-hotkeys';
import { getRouteApi } from '@tanstack/react-router';
import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter';
import { useMemo } from 'react';
import { foldedByUnit } from '../../../model/focus.ts';
import { fileName, progressOf } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { Count } from '../../components/count.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { useSay } from '../../components/toast.tsx';
import { useChange, useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { loadChange } from '../../data/load.ts';
import { appHotkeys } from '../../hotkeys.ts';
import { count, plural } from '../../lib/format.ts';
import { usePending } from '../../lib/pending.ts';
import { color, control, font, panel } from '../../theme/tokens.stylex.ts';
import { WaitingBar } from '../answer/waiting-bar.tsx';
import { useAnswer } from '../answer/watch.ts';
import { BaseBar } from '../bases/base-bar.tsx';
import { Journey } from '../canvas/journey.tsx';
import { CommentsButton } from '../comments/comments-button.tsx';
import { useFolds, useShownAs } from '../focus/focus.ts';
import { LookupsButton } from '../servers/lookups-button.tsx';
import { useFind } from '../place/find.tsx';
import { CopyBar } from '../share/copy-bar.tsx';
import { ShareButton } from '../share/share-button.tsx';
import { AskBar } from '../threads/ask-bar.tsx';

const route = getRouteApi('/');

const MODES = [
  { value: 'outline', label: 'Outline' },
  { value: 'files', label: 'Files' },
] as const;

export function Header() {
  const context = useReviewContext();
  const { client } = context;
  const { change, segments, review } = useChange();
  const { current } = useOutline();
  const { mode, scope, unit, history } = route.useSearch();
  const navigate = route.useNavigate();
  const say = useSay();
  // A copy of somebody's review shows the change as they saw it: what it takes in is not a choice there.
  const live = !client.shared;
  // In a pane beside a conversation there may be room for a few buttons only, and the answer is behind one of them.
  const beside = useAnswer().data?.direct === true;
  // The file that is open stays open in the other way of listing, though it may no longer be the first.
  const [shownMode, setMode] = usePending(mode, (next) => navigate({ search: (s) => ({ ...s, mode: next, file: s.file ?? current?.path }) }));
  const chooseMode = (next: typeof mode) => {
    if (next === shownMode) return;
    setMode(next);
    const place = current ? `${fileName(current.path)}${unit ? `, ${unit.slice(unit.indexOf('#') + 1)}` : ''}` : '';
    say(`${next === 'outline' ? 'Outline' : 'Files'} view. Same place: ${place}.`);
  };
  // The other scope is read before the address changes, so that the screen goes from one to the other in one step.
  const [shownScope, chooseScope] = usePending(scope, async (next) => {
    await loadChange(context, next);
    await navigate({ search: (s) => ({ ...s, scope: next }) });
  });
  const [shownHistory, chooseHistory] = usePending(history, (next) => navigate({ search: (s) => ({ ...s, history: next }) }));
  const find = useFind(current?.path);
  const openRules = () => void navigate({ search: (s) => ({ ...s, sheet: 'rules' as const }) });
  useHotkey(appHotkeys['outline.mode'], () => chooseMode(shownMode === 'outline' ? 'files' : 'outline'));
  useHotkey(appHotkeys['rules.open'], openRules);

  // What an agent folded away is never counted as read, nor as to be read (decision 0016).
  const folds = useFolds();
  const shownAs = useShownAs();
  const progress = useMemo(() => progressOf(segments, review.viewed, foldedByUnit(folds, segments)), [segments, review.viewed, folds]);
  const viewed = `${progress.percent}% viewed: ${count(progress.done)} of ${plural(progress.total, 'changed line')} in ${plural(change.shown.files, 'file')}`;
  const showFolded = () => void navigate({ search: (s) => ({ ...s, view: 'diff' as const }) });

  return (
    <header {...stylex.props(styles.header)}>
      <div {...stylex.props(styles.top)}>
        <div {...stylex.props(styles.about)}>
          <h1 title={change.title} {...stylex.props(styles.title)}>
            {change.title}
          </h1>
          <div {...stylex.props(styles.meta)}>
            {change.pullRequest ? <b>#{change.pullRequest}</b> : null}
            <span {...stylex.props(styles.code)}>
              {change.worktree ? 'working tree' : change.head} against {change.baseRef}
            </span>
            <span>{plural(change.total.files, 'file')}</span>
            <span {...stylex.props(styles.code, styles.added)}>+{count(change.total.additions)}</span>
            <span {...stylex.props(styles.code, styles.removed)}>−{count(change.total.deletions)}</span>
          </div>
        </div>
        <div {...stylex.props(styles.actions, beside && styles.wrapped)}>
          <Segmented label="View" value={shownMode} onChange={chooseMode} choices={MODES} />
          {live ? (
            <Button
              title="Switch between everything since the base (uncommitted work included) and committed work only"
              onClick={() => chooseScope(shownScope === 'all' ? 'committed' : 'all')}
            >
              {shownScope === 'all' ? 'Uncommitted included' : 'Committed only'}
            </Button>
          ) : null}
          <Button pressed={shownHistory} title="Show which commit last changed each existing line, and where removed code came from" onClick={() => chooseHistory(!shownHistory)}>
            Line history
          </Button>
          <Button title="Find in this file (/)" onClick={find.show} disabled={!current}>
            Find
          </Button>
          {live ? <LookupsButton /> : null}
          <ShareButton />
          <Button title="Rules for generated files (r)" onClick={openRules}>
            Rules
            <Count value={change.skipped.files} title="Files skipped by rules" />
          </Button>
          <CommentsButton />
        </div>
      </div>
      <CopyBar />
      <WaitingBar />
      <AskBar />
      <BaseBar />
      <Meter value={progress.percent} aria-label="Viewed" getValueLabel={() => viewed}>
        <MeterTrack {...stylex.props(styles.track)}>
          <MeterIndicator {...stylex.props(styles.fill)} />
        </MeterTrack>
      </Meter>
      <div {...stylex.props(styles.caption)}>
        <span>{viewed}</span>
        {progress.folded ? (
          <span data-folded="" {...stylex.props(styles.folded)}>
            {`${plural(progress.folded, 'changed line')} folded by an agent, not counted`}
            {shownAs === 'focus' ? (
              <Button look="link" title="Show every changed line: the Diff view" onClick={showFolded}>
                Show them
              </Button>
            ) : null}
          </span>
        ) : null}
        <span {...stylex.props(styles.grow)} />
        <span>
          {plural(change.skipped.files, 'file')} skipped by rules ({plural(change.skipped.additions + change.skipped.deletions, 'line')}), not counted
        </span>
      </div>
      <Journey />
    </header>
  );
}

// Laptop panels and below: the actions go under the title as one row, and do not wrap, but in a pane
// beside a conversation (raven host), where they take the rows they need.
const NARROW = '@container (max-width: 1100px)';

const styles = stylex.create({
  header: {
    minWidth: 0,
    paddingBlock: '10px 8px',
    paddingInline: panel.inset,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.line,
    backgroundColor: color.surface1,
  },
  top: {
    display: 'flex',
    flexDirection: { default: 'row', [NARROW]: 'column' },
    alignItems: { default: 'flex-start', [NARROW]: 'stretch' },
    gap: { default: 14, [NARROW]: 8 },
  },
  about: { minWidth: 0 },
  title: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: font.title,
    fontWeight: 600,
    lineHeight: 1.3,
  },
  meta: {
    display: 'flex',
    flexWrap: 'wrap',
    rowGap: 2,
    columnGap: 12,
    marginTop: 2,
    color: color.textMuted,
    fontSize: font.small,
  },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  added: { color: color.added },
  removed: { color: color.removed },
  actions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: { default: 'flex-end', [NARROW]: 'flex-start' },
    gap: control.gap,
    [control.height]: control.denseHeight,
    fontSize: font.dense,
    flexGrow: 0,
    flexShrink: 0,
    marginLeft: { default: 'auto', [NARROW]: 0 },
    overflowX: { default: 'visible', [NARROW]: 'auto' },
    scrollbarWidth: 'none',
  },
  wrapped: { flexWrap: 'wrap', flexShrink: 1, overflowX: 'visible' },
  track: {
    display: 'flex',
    height: 6,
    marginTop: 9,
    overflow: 'hidden',
    backgroundColor: color.surface2,
  },
  fill: { width: 'var(--meter-value)', backgroundColor: color.accent },
  caption: {
    display: 'flex',
    flexWrap: { default: 'nowrap', [NARROW]: 'wrap' },
    justifyContent: 'space-between',
    gap: 14,
    marginTop: 4,
    color: color.textMuted,
    fontSize: font.small,
  },
  folded: { display: 'inline-flex', gap: 8, color: color.text },
  grow: { flexGrow: 1 },
});
