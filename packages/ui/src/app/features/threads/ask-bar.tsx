// Shown when the reviewer has follow-ups written and not asked, or asked and with no agent yet: what
// stands, and the one button that asks them all. Asking takes nothing else with it: the comments and
// the answer stay where they are.
import * as stylex from '@stylexjs/stylex';
import { askedInWords, askInWords, inState } from '../../../model/threads.ts';
import { Bar } from '../../components/bar.tsx';
import { Button } from '../../components/button.tsx';
import { useSay } from '../../components/toast.tsx';
import { useAnswer } from '../answer/watch.ts';
import { useAsk, useOffersFollowups, useThreads } from './threads.ts';

export function AskBar() {
  const offers = useOffersFollowups();
  const threads = useThreads();
  const { data: answer } = useAnswer();
  const ask = useAsk();
  const say = useSay();
  if (!offers) return null;
  const drafts = inState(threads, 'draft').length;
  const words = askInWords(drafts, inState(threads, 'asked').length, answer);
  if (!words) return null;
  const askAll = async () => {
    try {
      const { asked, delivered } = await ask.mutateAsync(undefined);
      say(askedInWords(asked, delivered, answer));
    } catch (error) {
      say(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <Bar label="Your follow-ups" tone={drafts ? 'warn' : 'plain'}>
      <span data-ask-says="">{words.text}</span>
      {words.label ? (
        <Button size="small" look="primary" data-ask="" onClick={askAll} style={styles.end}>
          {words.label}
        </Button>
      ) : null}
    </Bar>
  );
}

const styles = stylex.create({
  end: { marginInlineStart: 'auto' },
});
