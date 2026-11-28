// Shown on a copy of somebody's review: whose it is, what a reader can do with it, and the name the
// reader's comments are signed with.
import * as stylex from '@stylexjs/stylex';
import type { Shared } from '../../../client.ts';
import { Bar } from '../../components/bar.tsx';
import { useAppForm } from '../../components/form.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { reviewQuery } from '../../data/queries.ts';

export function CopyBar() {
  const { client } = useReviewContext();
  return client.shared ? <AboutCopy shared={client.shared} /> : null;
}

function AboutCopy({ shared }: { shared: Shared }) {
  const { client, queryClient } = useReviewContext();
  const { change } = useChange();
  const form = useAppForm({
    defaultValues: { name: shared.name() ?? '' },
    onSubmit: async ({ value }) => {
      if (value.name === (shared.name() ?? '')) return;
      shared.setName(value.name);
      // Comments are shown as the reader's or somebody else's by the name: the review is read again.
      await queryClient.refetchQueries({ queryKey: reviewQuery(client, change.id).queryKey });
    },
  });
  const whose = shared.by ? `${shared.by}'s review` : 'a review';
  const when = new Date(shared.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <Bar label="About this copy">
      <span>
        This is a copy of {whose}, as it stood on {when}. Read it, walk its side trips, and add comments of your own: they stay in this browser until you save a copy to send back.
      </span>
      <form
        aria-label="Your name"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
        {...stylex.props(styles.sign)}
      >
        <form.AppField name="name" listeners={{ onBlur: () => void form.handleSubmit() }}>
          {(field) => <field.TextField label="Sign comments as" placeholder="your name" inline />}
        </form.AppField>
      </form>
    </Bar>
  );
}

const styles = stylex.create({
  sign: { marginInlineStart: 'auto' },
});
