// A side trip to one commit: its subject, who wrote it and when, its pull request, its message and
// the files it changed. The pull request's title and description are read from GitHub through the
// host once the pane is open. The description is Markdown, drawn by TanStack Markdown with raw HTML
// left as text, its links opening in a new tab, and its images as links to them: the page fetches
// nothing for it. A commit's message stays plain text. A squash merge often repeats the pull
// request's description as its message: then it is shown once.
import * as stylex from '@stylexjs/stylex';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { Markdown, type MarkdownComponents } from '@tanstack/markdown/react';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { ComponentProps, ReactNode } from 'react';
import type { CommitDetail, MethodOutput, PaneTarget } from '@raven/protocol';
import { ago, dateOf, sameText } from '../../../model/history.ts';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { commitQuery, pullRequestQuery } from '../../data/queries.ts';
import { count } from '../../lib/format.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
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
              <div data-description="" {...stylex.props(styles.markdown)}>
                <Markdown components={DESCRIPTION}>{body}</Markdown>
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

/** A link out of the review: it opens in a tab of its own, and the page it opens knows nothing of this one. */
function Outside({ href, children, style }: { href?: string | undefined; children: ReactNode; style?: stylex.StyleXStyles }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...stylex.props(styles.link, style)}>
      {children}
    </a>
  );
}

// What the description's Markdown is drawn as: each element in the review's own look, since nothing
// is styled from outside a part.
const DESCRIPTION: MarkdownComponents = {
  a: ({ href, children }: ComponentProps<'a'>) => <Outside href={href}>{children}</Outside>,
  img: ({ src, alt }: ComponentProps<'img'>) => <Outside href={typeof src === 'string' ? src : undefined}>{alt || 'An image'}</Outside>,
  p: ({ children }: ComponentProps<'p'>) => <p {...stylex.props(md.block)}>{children}</p>,
  h1: ({ children }: ComponentProps<'h1'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h2: ({ children }: ComponentProps<'h2'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h3: ({ children }: ComponentProps<'h3'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h4: ({ children }: ComponentProps<'h4'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h5: ({ children }: ComponentProps<'h5'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  h6: ({ children }: ComponentProps<'h6'>) => <h4 {...stylex.props(md.block, md.heading)}>{children}</h4>,
  ul: ({ children }: ComponentProps<'ul'>) => <ul {...stylex.props(md.block, md.list, md.bullets)}>{children}</ul>,
  ol: ({ children, start }: ComponentProps<'ol'>) => (
    <ol start={start} {...stylex.props(md.block, md.list, md.numbers)}>
      {children}
    </ol>
  ),
  blockquote: ({ children }: ComponentProps<'blockquote'>) => <blockquote {...stylex.props(md.block, md.quote)}>{children}</blockquote>,
  pre: ({ children }: ComponentProps<'pre'>) => <pre {...stylex.props(md.block, md.pre)}>{children}</pre>,
  code: ({ children }: ComponentProps<'code'>) => <code {...stylex.props(md.code)}>{children}</code>,
  hr: () => <hr {...stylex.props(md.rule)} />,
  table: ({ children }: ComponentProps<'table'>) => <table {...stylex.props(md.block, md.table)}>{children}</table>,
  th: ({ children }: ComponentProps<'th'>) => <th {...stylex.props(md.cell, md.th)}>{children}</th>,
  td: ({ children }: ComponentProps<'td'>) => <td {...stylex.props(md.cell)}>{children}</td>,
};

const styles = stylex.create({
  about: { paddingBlock: '12px 2px', paddingInline: 14 },
  subject: { fontSize: 15, fontWeight: 600, lineHeight: 1.35 },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  sub: { display: 'flex', flexWrap: 'wrap', rowGap: 4, columnGap: 14, marginTop: 6, color: color.textMuted, fontSize: 12 },
  link: { color: color.accentText, textDecorationLine: 'underline', textUnderlineOffset: 2 },
  lead: { maxWidth: '72ch', marginBlock: '2px 8px', lineHeight: 1.5 },
  muted: { color: color.textMuted },
  summary: {
    display: 'block',
    paddingBlock: '8px 2px',
    color: color.textMuted,
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  message: { maxWidth: '78ch', lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  markdown: { maxWidth: '78ch', lineHeight: 1.5, overflowWrap: 'anywhere' },
  file: { display: 'flex', gap: 8, minWidth: 0, paddingBlock: 2, fontSize: 12 },
  path: { minWidth: 0, fontFamily: font.mono },
  grow: { flexGrow: 1 },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
  added: { color: color.added },
  removed: { color: color.removed },
});

const md = stylex.create({
  block: { marginBlock: '0 8px' },
  heading: { fontSize: 13, fontWeight: 650 },
  list: { paddingInlineStart: 22 },
  bullets: { listStyleType: 'disc' },
  numbers: { listStyleType: 'decimal' },
  quote: { paddingInlineStart: 10, borderLeftWidth: 3, borderLeftStyle: 'solid', borderLeftColor: color.lineStrong, color: color.textMuted },
  pre: {
    overflow: 'auto',
    paddingBlock: 6,
    paddingInline: 10,
    backgroundColor: color.surface1,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: font.codeLine,
    whiteSpace: 'pre',
  },
  code: { paddingInline: 3, backgroundColor: color.surface2, fontFamily: font.mono, fontSize: '0.92em' },
  rule: { marginBlock: 10, borderWidth: 0, borderTopWidth: 1, borderTopStyle: 'solid', borderTopColor: color.line },
  table: { borderCollapse: 'collapse' },
  cell: { paddingBlock: 3, paddingInline: 8, borderWidth: 1, borderStyle: 'solid', borderColor: color.line, textAlign: 'start' },
  th: { fontWeight: 600 },
});
