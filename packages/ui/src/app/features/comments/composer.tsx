// Writing a comment under a line: what should change, or a question. It can be kept as a note
// instead, which explains the code to whoever reads the review and is sent to nobody: on the line
// of inquiry being walked, else on the reviewer's own. Escape, or Cancel, lets it go.
import * as stylex from '@stylexjs/stylex';
import { useCallback, useRef, type KeyboardEvent } from 'react';
import type { LineAt } from '../../../model/code.ts';
import { Button } from '../../components/button.tsx';
import { useAppForm } from '../../components/form.tsx';
import { useSay } from '../../components/toast.tsx';
import { useReviewContext } from '../../data/context.ts';
import { control } from '../../theme/tokens.stylex.ts';
import { useAddNote, useWalked } from '../notes/notes.ts';
import { box } from './line-comment.tsx';
import { useWriteComment } from './write.ts';

export interface ComposerProps {
  path: string;
  at: LineAt;
  /** Under a line with one column of numbers: a new or deleted file. */
  oneSide: boolean;
  /** Written, kept as a note, or let go: the composer is to go. */
  onDone: (at: LineAt) => void;
}

const failed = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function Composer({ path, at, oneSide, onDone }: ComposerProps) {
  const { client, host } = useReviewContext();
  const write = useWriteComment();
  const addNote = useAddNote();
  const walked = useWalked();
  const say = useSay();
  // The field takes the focus as it opens, and again when what was sent was nothing.
  const field = useRef<HTMLTextAreaElement | null>(null);
  const arrive = useCallback((el: HTMLTextAreaElement | null) => {
    field.current = el;
    el?.focus({ preventScroll: true });
  }, []);
  const where = `${at.side === 'old' ? 'removed line' : 'line'} ${at.line}`;
  // The button pressed goes with the composer, and the focus with it: the review takes it back, so the keys go on working.
  const done = () => {
    onDone(at);
    host.focus({ preventScroll: true });
  };
  const form = useAppForm({
    defaultValues: { body: '' },
    onSubmitMeta: { as: 'comment' } as { as: 'comment' | 'note' },
    onSubmit: async ({ value, meta }) => {
      const body = value.body.trim();
      try {
        if (meta.as === 'note') await addNote.mutateAsync({ path, line: at.line, body });
        else await write.mutateAsync({ path, at, body });
      } catch (error) {
        return say(failed(error));
      }
      done();
    },
    onSubmitInvalid: () => field.current?.focus(),
  });
  // On the old side there is nothing to explain: notes are about the code as it stands. A copy of a review takes no notes.
  const notes = !client.shared && at.side === 'new';
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    done();
  };

  return (
    <form
      aria-label={`Comment on ${where}`}
      data-composer={`${at.side}:${at.line}`}
      onKeyDown={escape}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit({ as: 'comment' });
      }}
      {...stylex.props(box.under, oneSide && box.oneSide)}
    >
      <form.AppField name="body" validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'Write something first.') }}>
        {(f) => <f.TextAreaField label={`Comment on ${where}`} quiet placeholder="What should change, or what do you want to ask?" inputRef={arrive} />}
      </form.AppField>
      <div {...stylex.props(styles.row)}>
        <form.AppForm>
          <form.Submit label={`Add comment on ${where}`}>Add comment</form.Submit>
        </form.AppForm>
        {notes ? (
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(submitting) => (
              <Button
                aria-label={`Keep as a note on ${where}`}
                title={walked ? `Keep this as a note on "${walked.title}": it explains, and is not sent to anybody` : 'Keep this as a note of your own: it explains, and is not sent to anybody'}
                disabled={submitting}
                onClick={() => form.handleSubmit({ as: 'note' })}
              >
                Keep as a note
              </Button>
            )}
          </form.Subscribe>
        ) : null}
        <Button aria-label={`Cancel the comment on ${where}`} onClick={done}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// In a pane beside a conversation: buttons past its edge could not be reached.
const NARROW = '@container (max-width: 600px)';

const styles = stylex.create({
  row: { display: 'flex', flexWrap: { default: 'nowrap', [NARROW]: 'wrap' }, gap: `calc(${control.gap} + 1px)`, marginTop: 7 },
});
