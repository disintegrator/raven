// A side trip to a place: some lines of a file about one of them. A file of the change shows them
// as its code is shown, the change marked in it, with the way to make it your place. Any other file
// is read at the head of the change, and shown read-only. Either shows the notes about its lines.
import * as stylex from '@stylexjs/stylex';
import { useQuery } from '@tanstack/react-query';
import type { PaneTarget } from '@raven/protocol';
import { decisionInWords } from '../../../model/outline.ts';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { fileQuery, textQuery } from '../../data/queries.ts';
import { color, font } from '../../theme/tokens.stylex.ts';
import { FileBlock } from '../code/file-block.tsx';
import { NoteCard } from '../notes/note-card.tsx';
import { useNotesOf } from '../notes/notes.ts';
import { CodeLines, languageOf } from './code-lines.tsx';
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
  if (view.error) return <Failed error={view.error} live={!client.shared} />;
  if (!view.data) return <Notice>Looking it up…</Notice>;
  return (
    <Section flush>
      <FileBlock file={file} view={view.data} whole={false} unit={undefined} hit={undefined} onUnfold={ignore} commentable={false} around={target.line} />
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
  const text = useQuery(textQuery(client, change.id, target.path, target.line));
  const notes = useNotesOf(target.path);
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
        <CodeLines path={target.path} language={languageOf(change.files, target.path)} start={r.start} lines={r.lines} mark={target.line} notes={notes} />
      </div>
      <p {...stylex.props(styles.muted)}>{`Lines ${r.start} to ${r.start + r.lines.length - 1} of ${r.total}. This file is not part of the change; it is shown read-only.`}</p>
    </Section>
  );
}

function Failed({ error, live }: { error: unknown; live: boolean }) {
  const why = error instanceof Error ? error.message : String(error);
  return <Notice>{live ? `Could not load this: ${why}` : why}</Notice>;
}

const styles = stylex.create({
  about: { paddingBlock: '12px 2px', paddingInline: 14 },
  move: { paddingInline: 14 },
  where: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    color: color.textMuted,
    fontFamily: font.mono,
    fontSize: 11.5,
  },
  preview: {
    marginBlock: '6px 8px',
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.line,
    backgroundColor: color.surface0,
  },
  muted: { color: color.textMuted, fontFamily: font.mono, fontSize: 11 },
});
