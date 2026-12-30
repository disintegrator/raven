// A side trip to the history of a unit of the change: the commits that shaped its lines before this
// review, newest first, each with what it changed there, followed back through edits and renames to
// the one that made them. The review's own change heads the list. A commit is a way on: clicked, it
// opens as a pane of its own (data-sha, heard by the canvas).
import * as stylex from '@stylexjs/stylex';
import { useQuery } from '@tanstack/react-query';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { HistoryEntry, PaneTarget } from '@raven/protocol';
import { ago, changesInWords, commitName, dateOf, diffLineKind } from '../../../model/history.ts';
import { fileName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange, useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { linesHistoryQuery } from '../../data/queries.ts';
import { count } from '../../lib/format.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { Section } from './locations.tsx';
import { Notice } from './notice.tsx';

type History = Extract<PaneTarget, { kind: 'history' }>;

export function HistoryBody({ target }: { target: History }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const { unitsByPath } = useOutline();
  const history = useQuery(linesHistoryQuery(client, change.id, target.path, target.start, target.end));
  if (history.error) {
    const why = history.error instanceof Error ? history.error.message : String(history.error);
    return <Notice>{client.shared ? why : `Could not load this: ${why}`}</Notice>;
  }
  if (!history.data) return <Notice>Looking it up…</Notice>;
  const r = history.data;
  const unit = unitsByPath.get(target.path)?.find((u) => u.base?.[0] === target.start && u.base?.[1] === target.end);
  const n = r.entries.length;
  const oldest = r.entries.at(-1);
  return (
    <>
      <div {...stylex.props(styles.about)}>
        <div {...stylex.props(styles.name)}>{target.name}</div>
        <div {...stylex.props(styles.tags)}>
          <Tag>{changesInWords(n, r.truncated)}</Tag>
          {oldest ? <Tag>{`since ${dateOf(oldest.commit.time)}`}</Tag> : null}
        </div>
        <p {...stylex.props(styles.sub)}>{`Lines ${r.start} to ${r.end} of ${fileName(r.path)} at the merge base, followed back through edits and renames.`}</p>
      </div>
      <Section title="Changes, newest first">
        {unit ? (
          <div data-entry="review" {...stylex.props(styles.entry, styles.review)}>
            <div {...stylex.props(styles.line)}>
              <b>This review</b>
              <span {...stylex.props(styles.grow)} />
              <span {...stylex.props(styles.code, styles.added)}>+{unit.additions}</span>
              {unit.deletions ? <span {...stylex.props(styles.code, styles.removed)}>−{unit.deletions}</span> : null}
            </div>
          </div>
        ) : null}
        {r.entries.map((e, i) => (
          <Entry key={e.commit.sha} entry={e} oldest={i === n - 1 && !r.truncated} />
        ))}
        {n ? null : <p {...stylex.props(styles.muted)}>No earlier changes found for these lines.</p>}
        {r.truncated ? <p {...stylex.props(styles.muted)}>Older changes are not shown.</p> : null}
      </Section>
    </>
  );
}

/** One change to the lines: its commit, when, why, how much, and the diff of these lines, folded. Sweeping changes and ignored ones are faded. */
function Entry({ entry: e, oldest }: { entry: HistoryEntry; oldest: boolean }) {
  const c = e.commit;
  const name = commitName(c);
  return (
    <div data-entry={c.sha} {...stylex.props(styles.entry)}>
      <div {...stylex.props(styles.line, (e.sweeping || e.ignored) && styles.faded)}>
        <Button look="link" data-sha={c.sha} data-commit={name} aria-label={`Open ${name}: ${c.subject}`} style={styles.sha}>
          {name}
        </Button>
        <span {...stylex.props(styles.muted, styles.nowrap)}>{ago(c.time)}</span>
        <span title={c.subject} data-subject="" {...stylex.props(styles.subject)}>
          {c.subject}
        </span>
        <span {...stylex.props(styles.grow)} />
        {oldest && e.deletions === 0 ? <Tag tone="good">created</Tag> : null}
        {e.sweeping ? <Tag title="A change across very many files, such as a rename">{`sweeping, ${count(e.files)} files`}</Tag> : null}
        {e.ignored ? <Tag title="Listed in .git-blame-ignore-revs">ignored revision</Tag> : null}
        <span {...stylex.props(styles.code, styles.added)}>+{e.additions}</span>
        {e.deletions ? <span {...stylex.props(styles.code, styles.removed)}>−{e.deletions}</span> : null}
      </div>
      <Collapsible>
        <CollapsibleTrigger {...stylex.props(styles.summary)}>What it changed here</CollapsibleTrigger>
        <CollapsiblePanel>
          <div data-diff="" {...stylex.props(styles.diff)}>
            {e.diff.map((l, i) => (
              <div key={i} {...stylex.props(styles.diffLine, kinds[diffLineKind(l)])}>
                {l}
              </div>
            ))}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

const styles = stylex.create({
  about: { paddingBlock: '12px 2px', paddingInline: panel.inset },
  name: { fontFamily: font.mono, fontSize: font.title, fontWeight: 600, lineHeight: 1.3, wordBreak: 'break-all' },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  sub: { marginTop: 6, color: color.textMuted, fontSize: font.small },
  entry: { paddingBlock: 6, borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: color.line },
  review: { paddingLeft: 9, boxShadow: `inset 3px 0 0 ${color.accentText}` },
  line: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 },
  faded: { opacity: 0.6 },
  sha: { fontFamily: font.mono },
  subject: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  grow: { flexGrow: 1 },
  muted: { color: color.textMuted },
  nowrap: { whiteSpace: 'nowrap' },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  added: { color: color.added },
  removed: { color: color.removed },
  summary: {
    display: 'block',
    paddingTop: 2,
    color: color.textMuted,
    fontSize: font.small,
    cursor: 'pointer',
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  diff: {
    marginTop: 4,
    overflow: 'auto',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.line,
    backgroundColor: color.surface0,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
  },
  diffLine: { paddingInline: 8, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
});

const kinds = stylex.create({
  hunk: { color: color.textFaint },
  add: { backgroundColor: color.addedBackground },
  remove: { backgroundColor: color.removedBackground },
  context: {},
});
