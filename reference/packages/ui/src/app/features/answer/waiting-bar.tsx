// Shown when a command is waiting for the review's answer, or an answer waits for a command: what
// stands, and what to do about it.
import * as stylex from '@stylexjs/stylex';
import { useMutation } from '@tanstack/react-query';
import { waitingInWords } from '../../../model/answer.ts';
import { Bar } from '../../components/bar.tsx';
import { Button } from '../../components/button.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { useOpenComments } from '../comments/open.ts';
import { useAnswer } from './watch.ts';

export function WaitingBar() {
  const { client } = useReviewContext();
  const { review } = useChange();
  const openComments = useOpenComments();
  const { data: answer, refetch } = useAnswer(true);
  const takeBack = useMutation({
    mutationFn: () => client.answers!.takeBack().catch(() => {}),
    onSettled: () => refetch(),
  });
  const unsent = review.comments.filter((c) => !c.sent).length;
  const words = waitingInWords(client.answers ? answer : undefined, unsent);
  if (!words) return null;
  return (
    <Bar label={words.ready ? 'Your answer' : 'Answer this review'} tone="warn">
      <span>{words.text}</span>
      {words.ready ? (
        <Button size="small" onClick={() => takeBack.mutateAsync()} style={styles.end}>
          Take it back
        </Button>
      ) : (
        <Button size="small" look="primary" onClick={openComments} style={styles.end}>
          Answer
        </Button>
      )}
    </Bar>
  );
}

const styles = stylex.create({
  end: { marginInlineStart: 'auto' },
});
