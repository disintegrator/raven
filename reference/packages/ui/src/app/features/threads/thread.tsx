// The follow-ups under a note, or under a line of inquiry's summary, and an agent's reply to each
// (decision 0026). A follow-up is the reviewer's question or remark: plain text with `code` in
// backticks, as a note is. A reply is Markdown, drawn as a summary is. A thread takes one follow-up
// at a time: the next is written once the last has its reply. The reviewer changes or takes away a
// follow-up until an agent has it; one an agent took and never replied to can be asked again.
import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';
import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import type { Followup, Thread, ThreadOn } from '@raven/protocol';
import { askedInWords, canFollowUp, followupInWords, goneInWords, isOpen } from '../../../model/threads.ts';
import { Button } from '../../components/button.tsx';
import { useAppForm } from '../../components/form.tsx';
import { Markdown } from '../../components/markdown.tsx';
import { useSay } from '../../components/toast.tsx';
import { useReviewContext } from '../../data/context.ts';
import { color, control, font, panel } from '../../theme/tokens.stylex.ts';
import { useAnswer } from '../answer/watch.ts';
import { Prose } from '../notes/note-card.tsx';
import { useAsk, useOffersFollowups, useRemoveFollowup, useThread, useWriteFollowup } from './threads.ts';

const failed = (error: unknown) => (error instanceof Error ? error.message : String(error));
const MAX = 4000;

export interface FollowupsProps {
  /** The note, or the line of inquiry whose summary, the follow-ups are under. */
  on: ThreadOn;
  /** What they are about, to name the thread and its controls: `the note "How Two counts, 1 of 2: line 5"`. */
  about: string;
  style?: StyleXStyles;
}

/** The thread under a note: nothing at all until there is a follow-up, or the page offers them. */
export function Followups({ on, about, style }: FollowupsProps) {
  const thread = useThread(on);
  const offers = useOffersFollowups();
  const [writing, setWriting] = useState(false);
  if (!thread?.followups.length && !offers) return null;
  return (
    <section data-thread={thread?.id ?? ''} aria-label={`Follow-ups on ${about}`} {...stylex.props(styles.thread, style)}>
      {thread ? <Said thread={thread} about={about} /> : null}
      {writing ? (
        <FollowupForm on={on} about={about} onDone={() => setWriting(false)} />
      ) : offers && canFollowUp(thread) ? (
        <div>
          <Button look="link" data-follow-up="" aria-label={`Follow up on ${about}`} onClick={() => setWriting(true)}>
            {thread?.followups.length ? 'Follow up again' : 'Follow up'}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * A thread whose note has gone (taken out of the review, or written anew): it stays where the note
 * was, with the note as it read, and can go on there.
 */
export function GoneThread({ thread, style }: { thread: Thread; style?: StyleXStyles }) {
  const offers = useOffersFollowups();
  const [writing, setWriting] = useState(false);
  const about = `a note of "${thread.about.title}" that has gone`;
  return (
    <section data-thread={thread.id} data-gone="" aria-label={`Follow-ups on ${about}`} {...stylex.props(styles.gone, style)}>
      <div {...stylex.props(styles.goneHead)}>{goneInWords(thread)}</div>
      {thread.about.note !== undefined ? <Prose text={thread.about.note} style={styles.goneNote} /> : null}
      <div {...stylex.props(styles.thread, styles.flush)}>
        <Said thread={thread} about={about} />
        {writing ? (
          <FollowupForm on={thread.on} about={about} onDone={() => setWriting(false)} />
        ) : offers && canFollowUp(thread) ? (
          <div>
            <Button look="link" aria-label={`Follow up on ${about}`} onClick={() => setWriting(true)}>
              Follow up again
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** The follow-ups of a thread, each with its reply, or what it waits for. */
function Said({ thread, about }: { thread: Thread; about: string }) {
  const [changing, setChanging] = useState<string | undefined>();
  return thread.followups.map((f) =>
    changing === f.id ? (
      <FollowupForm key={f.id} id={f.id} initial={f.body} about={about} onDone={() => setChanging(undefined)} />
    ) : (
      <Asked key={f.id} followup={f} onChange={() => setChanging(f.id)} />
    ),
  );
}

function Asked({ followup: f, onChange }: { followup: Followup; onChange: () => void }) {
  const { client } = useReviewContext();
  const offers = useOffersFollowups();
  const remove = useRemoveFollowup();
  const ask = useAsk();
  const { data: answer } = useAnswer();
  const say = useSay();
  // On the page the reviewer writes from, theirs are "You"; a copy of the review names whoever wrote them.
  const live = !client.shared;
  const askAgain = async () => {
    try {
      const { asked, delivered } = await ask.mutateAsync([f.id]);
      say(askedInWords(asked, delivered, answer));
    } catch (error) {
      say(failed(error));
    }
  };
  return (
    <div data-followup={f.id} data-state={f.state} {...stylex.props(styles.followup)}>
      <div {...stylex.props(styles.head)}>
        <span {...stylex.props(styles.who)}>{live ? 'You' : (f.author ?? 'The reviewer')}</span>
        {f.state === 'answered' ? null : <span data-followup-state="">{followupInWords(f)}</span>}
        <span {...stylex.props(styles.grow)} />
        {live && isOpen(f) ? (
          <>
            <Button look="link" aria-label="Change this follow-up" onClick={onChange}>
              Change
            </Button>
            <Button look="link" aria-label="Take this follow-up away" onClick={() => remove.mutateAsync(f.id).catch((error: unknown) => say(failed(error)))}>
              Remove
            </Button>
          </>
        ) : null}
        {live && offers && f.state === 'taken' ? (
          <Button look="link" title="An agent took this and has not replied: ask it again" onClick={askAgain}>
            Ask again
          </Button>
        ) : null}
      </div>
      <Prose text={f.body} />
      {f.reply ? (
        <div data-reply="" {...stylex.props(styles.reply)}>
          <div {...stylex.props(styles.replyHead)}>{f.reply.author}</div>
          <Markdown source={f.reply.body} />
        </div>
      ) : null}
    </div>
  );
}

interface FollowupFormProps {
  /** Where a new follow-up goes. */
  on?: ThreadOn;
  /** The follow-up being changed, with what it said. */
  id?: string;
  initial?: string;
  about: string;
  onDone: () => void;
}

/** Writing a follow-up, or changing one: kept as a draft until Ask. Escape, or Cancel, lets it go. */
function FollowupForm({ on, id, initial = '', about, onDone }: FollowupFormProps) {
  const { host } = useReviewContext();
  const write = useWriteFollowup();
  const say = useSay();
  const field = useRef<HTMLTextAreaElement | null>(null);
  const arrive = useCallback((el: HTMLTextAreaElement | null) => {
    field.current = el;
    el?.focus({ preventScroll: true });
  }, []);
  // The form goes, and the focus with it: the review takes it back, so the keys go on working.
  const done = () => {
    onDone();
    host.focus({ preventScroll: true });
  };
  const form = useAppForm({
    defaultValues: { body: initial },
    onSubmit: async ({ value }) => {
      const body = value.body.trim();
      try {
        await write.mutateAsync(id ? { id, body } : { on: on!, body });
      } catch (error) {
        return say(failed(error));
      }
      done();
    },
    onSubmitInvalid: () => field.current?.focus(),
  });
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    done();
  };
  const label = id ? `Change your follow-up on ${about}` : `Follow up on ${about}`;
  return (
    <form
      aria-label={label}
      data-followup-form=""
      onKeyDown={escape}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
      {...stylex.props(styles.form)}
    >
      <form.AppField
        name="body"
        validators={{ onSubmit: ({ value }) => (!value.trim() ? 'Write something first.' : value.trim().length > MAX ? `A follow-up is at most ${MAX.toLocaleString('en-US')} characters.` : undefined) }}
      >
        {(f) => <f.TextAreaField label={label} quiet placeholder="A question about this, or a remark. Asked with any others when you press Ask." inputRef={arrive} />}
      </form.AppField>
      <div {...stylex.props(styles.row)}>
        <form.AppForm>
          <form.Submit label={id ? 'Keep this follow-up' : `Add a follow-up on ${about}`}>{id ? 'Keep' : 'Add follow-up'}</form.Submit>
        </form.AppForm>
        <Button aria-label={id ? 'Leave this follow-up as it was' : `Cancel the follow-up on ${about}`} onClick={done}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// In a pane beside a conversation: buttons past its edge could not be reached.
const NARROW = '@container (max-width: 600px)';

const styles = stylex.create({
  thread: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    gap: 8,
    marginBlockStart: 8,
    paddingBlockStart: 7,
    borderTopWidth: 1,
    borderTopStyle: 'dashed',
    borderTopColor: `color-mix(in srgb, ${color.note} 35%, transparent)`,
    fontFamily: font.ui,
    fontSize: font.size,
    lineHeight: 1.5,
    whiteSpace: 'normal',
  },
  flush: { marginBlockStart: 6 },
  followup: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2, minWidth: 0 },
  head: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 2, color: color.textMuted, fontSize: font.small },
  who: { color: color.text, fontWeight: 600 },
  grow: { flexGrow: 1 },
  reply: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    gap: 2,
    marginBlockStart: 5,
    paddingInlineStart: 10,
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: color.note,
  },
  replyHead: { color: color.note, fontSize: font.small, fontWeight: 600 },
  form: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 7 },
  row: { display: 'flex', flexWrap: { default: 'nowrap', [NARROW]: 'wrap' }, gap: `calc(${control.gap} + 1px)` },
  gone: {
    paddingBlock: 8,
    paddingInline: 11,
    color: color.text,
    backgroundColor: color.surface1,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: `color-mix(in srgb, ${color.note} 45%, transparent)`,
    borderLeftWidth: 3,
    borderRadius: panel.radius,
    fontFamily: font.ui,
    fontSize: font.size,
    lineHeight: 1.5,
    whiteSpace: 'normal',
  },
  goneHead: { color: color.textMuted, fontSize: font.small },
  goneNote: { marginBlockStart: 3, color: color.textMuted },
});
