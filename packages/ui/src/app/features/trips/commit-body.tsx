// A side trip to one commit: its subject, who wrote it and when, its pull request, its message and
// the files it changed. The pull request's title and description are read from GitHub through the
// host once the pane is open. The description is Markdown, drawn by TanStack Markdown with raw HTML
// left as text, its links opening in a new tab, and its images as links to them: the page fetches
// nothing for it. A commit's message stays plain text. A squash merge often repeats the pull
// request's description as its message: then it is shown once.
import * as stylex from '@stylexjs/stylex';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { CommitDetail, MethodOutput, PaneTarget } from '@raven/protocol';
import { ago, dateOf, sameText } from '../../../model/history.ts';
import { Markdown, Outside } from '../../components/markdown.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { commitQuery, pullRequestQuery } from '../../data/queries.ts';
import { count } from '../../lib/format.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { Section } from './locations.tsx';
import { Notice } from './notice.tsx';

type Commit = Extract<PaneTarget, { kind: 'commit' }>;

export function CommitBody({ target }: { target: Commit }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const commit = useQuery(commitQuery(client, change.id, target.sha));
  const c = commit.data;
  const pull = useQuery({ ...pullRequestQuery(client, change.id, c?.pr ?? 0), enabled: !!c?.pr });
  if (commit.error) {
    const why = commit.error instanceof Error ? commit.error.message : String(commit.error);
    return <Notice>{client.shared ? why : `Could not load this: ${why}`}</Notice>;
  }
  if (!c) return <Notice>Looking it up…</Notice>;
  const description = pull.data?.pr?.body.replace(/\r\n/g, '\n').trim();
  const once = description !== undefined && sameText(description, c.body);
  return (
    <>
      <div {...stylex.props(styles.about)}>
        <div data-subject="" {...stylex.props(styles.subject)}>
          {c.subject}
        </div>
        <div {...stylex.props(styles.tags)}>
          {c.pr ? <Tag>{`#${c.pr}`}</Tag> : null}
          <Tag>{c.sha.slice(0, 10)}</Tag>
          <Tag>{`${dateOf(c.time)}, ${ago(c.time)}`}</Tag>
        </div>
        <p data-author="" {...stylex.props(styles.sub)}>
          <span>
            Written by <b>{c.author.name}</b>
            {c.author.email ? ` <${c.author.email}>` : ''}
          </span>
        </p>
        {c.prUrl || c.url ? (
          <p {...stylex.props(styles.sub)}>
            {c.prUrl ? <Outside href={c.prUrl}>{`Open #${c.pr} on GitHub`}</Outside> : null}
            {c.url ? <Outside href={c.url}>Open the commit on GitHub</Outside> : null}
          </p>
        ) : null}
      </div>
      {c.pr ? <PullRequest number={c.pr} pull={pull} /> : null}
      {c.body && !once ? (
        <Section>
          <Collapsible defaultOpen={c.body.split('\n').length <= 16}>
            <CollapsibleTrigger {...stylex.props(styles.summary)}>Commit message</CollapsibleTrigger>
            <CollapsiblePanel>
              <div data-message="" {...stylex.props(styles.message)}>
                {c.body}
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </Section>
      ) : null}
      <Files commit={c} />
    </>
  );
}

type Pull = UseQueryResult<MethodOutput<'history.pullRequest'>>;

/** The pull request the commit came from, as GitHub has it, or why it could not be read. */
function PullRequest({ number, pull }: { number: number; pull: Pull }) {
  const title = `Pull request #${number}`;
  const failed = pull.error ? (pull.error instanceof Error ? pull.error.message : String(pull.error)) : pull.data && !pull.data.pr ? (pull.data.unavailable ?? 'GitHub gave no answer') : undefined;
  const pr = pull.data?.pr;
  const body = pr?.body.replace(/\r\n/g, '\n').trim();
  return (
    <Section title={title}>
      <div data-pull-request="">
        {failed !== undefined ? (
          <p {...stylex.props(styles.muted)}>{`Could not fetch it: ${failed}.`}</p>
        ) : !pr ? (
          <p {...stylex.props(styles.muted)}>Fetching its description from GitHub…</p>
        ) : (
          <>
            <p {...stylex.props(styles.lead)}>
              <b>{pr.title}</b>
              {pr.author ? `, opened by @${pr.author}` : ''}
              {pr.mergedAt ? `, merged ${pr.mergedAt.slice(0, 10)}` : ''}
            </p>
            {body ? (
              <div data-description="">
                <Markdown source={body} />
              </div>
            ) : (
              <p {...stylex.props(styles.muted)}>It has no description.</p>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

/** The files the commit changed, the first sixty of them. */
function Files({ commit: c }: { commit: CommitDetail }) {
  return (
    <Section title="Files it changed" count={count(c.filesTotal)}>
      {c.files.slice(0, 60).map((f) => (
        <div key={f.path} data-changed-file="" {...stylex.props(styles.file)}>
          <span title={f.path} {...stylex.props(styles.path)}>
            {f.path}
          </span>
          <span {...stylex.props(styles.grow)} />
          <span {...stylex.props(styles.code, styles.added)}>+{f.additions}</span>
          {f.deletions ? <span {...stylex.props(styles.code, styles.removed)}>−{f.deletions}</span> : null}
        </div>
      ))}
      {c.filesTotal > 60 ? <p {...stylex.props(styles.muted)}>{`and ${count(c.filesTotal - 60)} more`}</p> : null}
    </Section>
  );
}

const styles = stylex.create({
  about: { paddingBlock: '12px 2px', paddingInline: panel.inset },
  subject: { fontSize: font.title, fontWeight: 600, lineHeight: 1.35 },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  sub: { display: 'flex', flexWrap: 'wrap', rowGap: 4, columnGap: 14, marginTop: 6, color: color.textMuted, fontSize: font.small },
  lead: { marginBlock: '2px 8px', lineHeight: 1.5 },
  muted: { color: color.textMuted },
  summary: {
    display: 'block',
    paddingBlock: '8px 2px',
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
    cursor: 'pointer',
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  message: { lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' },
  file: { display: 'flex', gap: 8, minWidth: 0, paddingBlock: 2, fontSize: font.small },
  path: { minWidth: 0, fontFamily: font.mono },
  grow: { flexGrow: 1 },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  added: { color: color.added },
  removed: { color: color.removed },
});
