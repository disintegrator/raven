// A side trip to a place: some lines of a file about one of them. A file of the change shows them
// as its code is shown, the change marked in it, with the way to make it your place. Any other file
// is read at the head of the change, and shown read-only. Either shows the notes about its lines.
// A pane a walk opened shows all of its stops' lines, and of the walk's notes only its own: each
// note of a line of inquiry is drawn once, in its own pane (decision 0020).
import * as stylex from '@stylexjs/stylex';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { PaneTarget } from '@raven/protocol';
import { walkPanes } from '@raven/protocol/capture';
import type { NoteAt } from '../../../model/notes.ts';
import { decisionInWords } from '../../../model/outline.ts';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { fileQuery, textQuery } from '../../data/queries.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { FileBlock } from '../code/file-block.tsx';
import { NoteCard } from '../notes/note-card.tsx';
import { useInquiries, useNotesOf } from '../notes/notes.ts';
import { CodeLines } from './code-lines.tsx';
import { MoveButton, Section } from './locations.tsx';
import { Notice } from './notice.tsx';

type Place = Extract<PaneTarget, { kind: 'place' }>;

const ignore = () => {};

export function PlaceBody({ target }: { target: Place }) {
  const { change } = useChange();
  const f = change.files.find((x) => x.path === target.path);
  return (
    <>
      <div {...stylex.props(styles.about)}>
        <div data-where="" {...stylex.props(styles.where)}>
          <span>{`${target.path}:${target.line}`}</span>
          {f ? <Tag>{f.disposition === 'shown' ? 'part of this change' : `skipped: ${decisionInWords(f.decidedBy)}`}</Tag> : <Tag>unchanged file</Tag>}
        </div>
      </div>
      {f && (f.newBlob || f.oldBlob) ? <InChange target={target} /> : <Outside target={target} />}
    </>
  );
}

/** About a line of a file of the change: the lines around it, as the file's code. */
function InChange({ target }: { target: Place }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const file = change.files.find((x) => x.path === target.path)!;
  const view = useQuery(fileQuery(client, change.id, target.path));
  const only = useOwnNotes(target);
  if (view.error) return <Failed error={view.error} live={!client.shared} />;
  if (!view.data) return <Notice>Looking it up…</Notice>;
  return (
    <Section flush>
      <FileBlock file={file} view={view.data} whole={false} unit={undefined} hit={undefined} onUnfold={ignore} commentable={false} around={{ line: target.line, end: target.end }} only={only} />
      <div {...stylex.props(styles.move)}>
        <MoveButton path={target.path} line={target.line} />
      </div>
    </Section>
  );
}

/** About a line of a file outside the change: the lines around it, at the head of the change, read-only. */
function Outside({ target }: { target: Place }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const live = !client.shared;
  const text = useQuery(textQuery(client, change.id, target.path, target.line, target.end));
  const every = useNotesOf(target.path);
  const only = useOwnNotes(target);
  const notes = useMemo(() => (only ? every.filter(only) : every), [every, only]);
  if (text.error) return <Failed error={text.error} live={live} />;
  if (!text.data) return <Notice>Looking it up…</Notice>;
  const r = text.data;
  return (
    <Section>
      {notes
        .filter((n) => n.stop.line === undefined)
        .map((n) => (
          <NoteCard key={`${n.inquiry.id}:${n.stop.id}`} note={n} place="file" />
        ))}
      <div {...stylex.props(styles.preview)}>
        <CodeLines path={target.path} tokens={r.tokens} start={r.start} lines={r.lines} mark={target.line} notes={notes} />
      </div>
      <p {...stylex.props(styles.muted)}>{`Lines ${r.start} to ${r.start + r.lines.length - 1} of ${r.total}. This file is not part of the change; it is shown read-only.`}</p>
    </Section>
  );
}

/**
 * The notes a pane shows, when it is a pane of a walk: its own stops' notes, and other lines of
 * inquiry's notes on its lines. The walk's other stops have panes of their own. Any other pane shows
 * every note about its lines.
 */
function useOwnNotes(target: Place): ((note: NoteAt) => boolean) | undefined {
  const inquiries = useInquiries();
  return useMemo(() => {
    if (target.inquiry === undefined) return undefined;
    const walked = inquiries.find((q) => q.id === target.inquiry);
    // The pane of the walk as it is now written: one whose stops moved shows none of the walk's notes.
    const pane = walked && walkPanes(walked.stops).find((p) => p.path === target.path && p.line === target.line);
    return (note) => (note.inquiry.id === target.inquiry ? !!pane && pane.stops.includes(note.index) : note.stop.line !== undefined);
  }, [inquiries, target.inquiry, target.path, target.line]);
}

function Failed({ error, live }: { error: unknown; live: boolean }) {
  const why = error instanceof Error ? error.message : String(error);
  return <Notice>{live ? `Could not load this: ${why}` : why}</Notice>;
}

const styles = stylex.create({
  about: { paddingBlock: '12px 2px', paddingInline: panel.inset },
  move: { paddingInline: panel.inset },
  where: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    color: color.textMuted,
    fontFamily: font.mono,
    fontSize: font.label,
  },
  preview: {
    marginBlock: '6px 8px',
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.line,
    backgroundColor: color.surface0,
  },
  muted: { color: color.textMuted, fontFamily: font.mono, fontSize: font.tiny },
});
