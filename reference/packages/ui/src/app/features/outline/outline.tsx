// The outline: the lines of inquiry written out for the review, the files of the change in the
// order they are read, the units of the one that is open, and what the rules skipped. Each file is a link, so a place in the review can be sent to
// somebody or opened in another tab.
import * as stylex from '@stylexjs/stylex';
import { useHotkey } from '@tanstack/react-hotkeys';
import { getRouteApi, Link } from '@tanstack/react-router';
import type { ChangedFile, ReviewState, Segment } from '@raven/protocol';
import { fileName, fileProgress, unitKind, unitName } from '../../../model/outline.ts';
import { useChange, useOutline } from '../../data/change.ts';
import { appHotkeys } from '../../hotkeys.ts';
import { count, plural } from '../../lib/format.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { FoldButton } from '../canvas/dock.tsx';
import { FocusWatch } from '../focus/watch.tsx';
import { NotesWatch } from '../notes/watch.tsx';
import { ThreadsWatch } from '../threads/watch.tsx';
import { Inquiries } from './inquiries.tsx';
import { Skipped } from './skipped.tsx';

const route = getRouteApi('/');

const STATUS_LETTER: Record<ChangedFile['status'], string> = { added: 'A', modified: 'M', deleted: 'D', renamed: 'R', copied: 'C', typechange: 'T' };

export function Outline() {
  const { review } = useChange();
  const { groups, order, unitsByPath, current } = useOutline();
  const { mode, unit } = route.useSearch();
  const navigate = route.useNavigate();

  const step = (by: number) => {
    const at = order.findIndex((f) => f.path === current?.path);
    const next = order[Math.max(0, Math.min(order.length - 1, at + by))];
    if (next && next.path !== current?.path) void navigate({ search: (s) => ({ ...s, tree: undefined, file: next.path, unit: undefined }) });
  };
  useHotkey(appHotkeys['file.next'], () => step(1));
  useHotkey(appHotkeys['file.previous'], () => step(-1));

  return (
    <section aria-label="Outline" {...stylex.props(styles.pane)}>
      <nav aria-label="Files of the change" {...stylex.props(styles.list)}>
        <div {...stylex.props(styles.head)}>
          <h2 {...stylex.props(styles.heading)}>{mode === 'outline' ? 'Outline' : 'Files'}</h2>
          <span {...stylex.props(styles.end)}>
            <span {...stylex.props(styles.tally)}>{plural(order.length, 'file')}</span>
            <FoldButton />
          </span>
        </div>
        <Inquiries />
        <NotesWatch />
        <ThreadsWatch />
        <FocusWatch />
        {mode === 'outline' ? (
          <p {...stylex.props(styles.note)}>Grouped by package, largest change first; tests after the code they test. An agent-written guide will replace this order.</p>
        ) : null}
        {groups.map((group) => (
          <section key={group.dir} aria-label={group.dir || 'The repository root'}>
            <div title={group.dir} {...stylex.props(styles.folder)}>
              <span {...stylex.props(styles.clip)}>{group.dir || '(repository root)'}</span>
              {mode === 'outline' ? <span {...stylex.props(styles.folderLines)}>{count(group.lines)}</span> : null}
            </div>
            <ul>
              {group.files.map((file) => {
                const units = unitsByPath.get(file.path) ?? [];
                const open = file.path === current?.path;
                return (
                  <li key={file.path}>
                    <FileRow file={file} units={units} viewed={review.viewed} open={open} />
                    {open && units.length > 1 ? <Units units={units} viewed={review.viewed} inFocus={unit} /> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <Skipped />
      </nav>
    </section>
  );
}

function FileRow({ file, units, viewed, open }: { file: ChangedFile; units: Segment[]; viewed: ReviewState['viewed']; open: boolean }) {
  const { done, changed } = fileProgress(units, viewed);
  return (
    <Link
      from="/"
      search={(s) => ({ ...s, tree: undefined, file: file.path, unit: undefined })}
      title={file.path}
      aria-current={open ? 'page' : undefined}
      data-file={file.path}
      {...stylex.props(styles.row, styles.file, open && styles.current)}
    >
      <span {...stylex.props(styles.status, file.status === 'added' && styles.added, file.status === 'deleted' && styles.removed)}>{STATUS_LETTER[file.status]}</span>
      <span {...stylex.props(styles.clip, done && styles.done, changed && styles.changed)}>{fileName(file.path)}</span>
      <span {...stylex.props(styles.sizes)}>
        <span {...stylex.props(styles.added)}>+{file.additions}</span>
        {file.deletions ? <span {...stylex.props(styles.removed)}> −{file.deletions}</span> : null}
      </span>
    </Link>
  );
}

/** The units of the open file: its declarations, each a place in it. */
function Units({ units, viewed, inFocus }: { units: Segment[]; viewed: ReviewState['viewed']; inFocus: string | undefined }) {
  return (
    <ul {...stylex.props(styles.units)}>
      {units.map((u) => (
        <li key={u.key}>
          <Link
            from="/"
            search={(s) => ({ ...s, tree: undefined, unit: u.key })}
            aria-current={u.key === inFocus ? 'location' : undefined}
            data-unit={u.key}
            {...stylex.props(styles.row, styles.unit, u.key === inFocus && styles.currentUnit, viewed[u.key] === 'viewed' && styles.viewedUnit)}
          >
            <span {...stylex.props(styles.kind)}>{unitKind(u)}</span>
            <span {...stylex.props(styles.clip, styles.grow)}>{unitName(u)}</span>
            <span {...stylex.props(styles.added)}>+{u.additions}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const styles = stylex.create({
  // As wide as the canvas's dock, which has the edge, and folds it to a rail (features/canvas/dock.tsx).
  pane: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 1,
    minWidth: 0,
    backgroundColor: color.surface1,
  },
  end: { display: 'flex', alignItems: 'center', gap: 8 },
  list: {
    flexGrow: 1,
    minHeight: 0,
    overflow: 'auto',
    overscrollBehaviorY: 'contain',
    padding: 8,
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    position: 'sticky',
    top: -8,
    zIndex: 1,
    marginTop: -8,
    paddingBlock: '8px 6px',
    paddingInline: '8px 4px',
    backgroundColor: color.surface1,
  },
  heading: { fontSize: 'inherit', fontWeight: 600 },
  tally: { color: color.textMuted, fontFamily: font.mono, fontSize: font.tiny },
  note: {
    paddingInline: 8,
    paddingBottom: 8,
    color: color.textMuted,
    fontSize: font.small,
    lineHeight: 1.45,
  },
  folder: {
    display: 'flex',
    gap: 6,
    paddingBlock: '9px 2px',
    paddingInline: 8,
    color: color.textFaint,
    fontFamily: font.mono,
    fontSize: font.label,
    whiteSpace: 'nowrap',
  },
  folderLines: { marginLeft: 'auto', fontFamily: font.ui },
  clip: {
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  grow: { flexGrow: 1 },
  row: {
    width: '100%',
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: -2,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  file: {
    display: 'grid',
    gridTemplateColumns: '12px minmax(0, 1fr) auto',
    alignItems: 'baseline',
    gap: 6,
    paddingBlock: 3,
    paddingInline: 8,
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
  },
  current: { backgroundColor: color.surface2 },
  status: { color: color.textFaint, fontFamily: font.mono, fontSize: font.tiny },
  done: { color: color.textFaint, textDecorationLine: 'line-through' },
  changed: { color: color.warn },
  sizes: { fontFamily: font.mono, fontSize: font.tiny },
  added: { color: color.added },
  removed: { color: color.removed },
  units: {
    marginBlock: '1px 4px',
    marginLeft: 18,
    paddingLeft: 8,
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: color.lineStrong,
  },
  unit: {
    display: 'flex',
    gap: 6,
    paddingBlock: 2,
    paddingInline: 6,
    fontFamily: font.mono,
    fontSize: font.label,
    color: { default: color.textMuted, ':hover': color.text },
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
  },
  currentUnit: { backgroundColor: color.surface2, color: color.text },
  viewedUnit: { color: color.textFaint },
  kind: { minWidth: 44, color: color.textFaint },
});
