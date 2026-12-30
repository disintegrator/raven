// The comments, and what is done with them, which the host decides: sent to an agent of the host's,
// given as the review's answer to a command that asks for it, or, in a copy of somebody's review,
// saved in a copy to send back. Any of them can be copied as Markdown. Open or not is in the address.
import * as stylex from '@stylexjs/stylex';
import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Suspense, useState } from 'react';
import { answeredInWords, answerInWords } from '../../../model/answer.ts';
import { Button } from '../../components/button.tsx';
import { Select } from '../../components/select.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { agentsQuery, feedbackQuery, reviewQuery } from '../../data/queries.ts';
import { usePending } from '../../lib/pending.ts';
import { color, control } from '../../theme/tokens.stylex.ts';
import { useEnd } from '../answer/ending.tsx';
import { useAnswer } from '../answer/watch.ts';
import { useShare } from '../share/share.ts';
import { CommentList } from './comment-list.tsx';

const route = getRouteApi('/');

interface Feedback {
  /** The comments not sent yet, as Markdown. */
  markdown: string;
  /** How many there are. */
  count: number;
  close: () => void;
}

export function CommentsSheet() {
  const { client } = useReviewContext();
  const { sheet } = route.useSearch();
  const navigate = route.useNavigate();
  const [open, setOpen] = usePending(sheet === 'comments', (next) => navigate({ search: (s) => ({ ...s, sheet: next ? ('comments' as const) : undefined }) }));
  const answering = !client.shared && !!client.answers;
  return (
    <Sheet title={answering ? 'Your answer' : 'Comments'} open={open} onClose={() => setOpen(false)}>
      <Suspense fallback={<p {...stylex.props(styles.muted)}>Reading the comments…</p>}>
        <Comments close={() => setOpen(false)} />
      </Suspense>
    </Sheet>
  );
}

function Comments({ close }: { close: () => void }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const { data: feedback } = useSuspenseQuery(feedbackQuery(client, change.id));
  const given = { markdown: feedback.markdown, count: feedback.comments.length, close };
  return (
    <>
      <CommentList />
      {client.shared ? <ForReader {...given} /> : client.answers ? <Answer {...given} /> : <ToAgent {...given} />}
    </>
  );
}

/** Copies the comments as Markdown, and says whether that could be done. */
function useCopy(markdown: string) {
  const { host } = useReviewContext();
  const say = useSay();
  return () => {
    const clipboard = host.ownerDocument.defaultView?.navigator.clipboard;
    return (clipboard ? clipboard.writeText(markdown) : Promise.reject(new Error('no clipboard'))).then(
      () => say('Copied as Markdown.'),
      () => say('Copy is not available here.'),
    );
  };
}

/** In a copy of somebody's review: the reader's comments go back in a copy of the file. */
function ForReader({ markdown, count: n, close }: Feedback) {
  const share = useShare();
  const copy = useCopy(markdown);
  const them = n === 1 ? 'it' : 'them';
  return (
    <>
      <p {...stylex.props(styles.muted, styles.spaced)}>
        {n
          ? `Your ${n === 1 ? 'comment is' : `${n} comments are`} kept in this browser. To send ${them} back, save a copy of this file with ${them} in it, or copy ${them} as text.`
          : 'To comment, hover a line and press the + beside its number. Your comments stay in this browser until you save a copy to send back.'}
      </p>
      <div {...stylex.props(styles.row)}>
        <Button
          look="primary"
          disabled={!n || !share}
          onClick={() => {
            const saved = share?.();
            close();
            return saved;
          }}
        >
          {n ? `Save a copy with my ${n === 1 ? 'comment' : `${n} comments`}` : 'Save a copy'}
        </Button>
        <Button disabled={!n} onClick={copy}>
          Copy as Markdown
        </Button>
      </div>
    </>
  );
}

/** Where a command can ask for the review's answer: the comments not sent yet, or approval with none. */
function Answer({ markdown, count: n, close }: Feedback) {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const { data: state, refetch } = useAnswer();
  const end = useEnd();
  const say = useSay();
  const copy = useCopy(markdown);
  const answers = client.answers!;
  const give = useMutation({
    mutationFn: async () => (n ? answers.send(change.id) : { ...(await answers.approve(change.id)), sent: 0 }),
    onSuccess: async (result) => {
      const words = answeredInWords(state, n, result);
      if ('ended' in words) return end(words.ended);
      // The review stays open: more can be read and written, and the next command that asks is shown.
      await queryClient.refetchQueries({ queryKey: reviewQuery(client, change.id).queryKey });
      await queryClient.invalidateQueries({ queryKey: feedbackQuery(client, change.id).queryKey });
      close();
      await refetch();
      say(words.said);
    },
    onError: (error) => say(error instanceof Error ? error.message : String(error)),
  });
  const { explain, label } = answerInWords(state, n);
  return (
    <>
      <p {...stylex.props(styles.muted, styles.spaced)}>{explain}</p>
      <div {...stylex.props(styles.row)}>
        <Button look="primary" onClick={() => give.mutateAsync().catch(() => {})}>
          {label}
        </Button>
        {n ? <Button onClick={copy}>Copy as Markdown</Button> : null}
      </div>
    </>
  );
}

/** Where the host has agents of its own: the comments not sent yet go to the one chosen. */
function ToAgent({ markdown, count: n, close }: Feedback) {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const { data: agents } = useSuspenseQuery(agentsQuery(client));
  const [chosen, choose] = useState(agents[0]?.id ?? '');
  const say = useSay();
  const copy = useCopy(markdown);
  const send = useMutation({
    mutationFn: () => client.send(change.id, chosen),
    onSuccess: async (sent) => {
      await queryClient.refetchQueries({ queryKey: reviewQuery(client, change.id).queryKey });
      await queryClient.invalidateQueries({ queryKey: feedbackQuery(client, change.id).queryKey });
      close();
      say(`Sent ${sent} comment${sent === 1 ? '' : 's'} to the agent.`);
    },
    onError: (error) => say(error instanceof Error ? error.message : String(error)),
  });
  return (
    <div {...stylex.props(styles.row)}>
      {agents.length ? (
        <Select label="Agent to send to" value={chosen} onChange={choose} choices={agents.map((a) => ({ value: a.id, label: `${a.title} (${a.status})` }))} />
      ) : (
        <span {...stylex.props(styles.muted)}>No agents in this workspace to send to.</span>
      )}
      <Button look="primary" disabled={!n || !agents.length} onClick={() => send.mutateAsync().catch(() => {})}>
        Send {n} to the agent
      </Button>
      <Button disabled={!n} onClick={copy}>
        Copy as Markdown
      </Button>
    </div>
  );
}

const styles = stylex.create({
  muted: { color: color.textMuted },
  spaced: { maxWidth: '78ch', lineHeight: 1.55 },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: `calc(${control.gap} + 1px)`, marginTop: 7 },
});
