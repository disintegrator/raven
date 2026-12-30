// Adding a rule: a pattern, what it says of the files it matches, and where it is kept.
import * as stylex from '@stylexjs/stylex';
import { useMutation } from '@tanstack/react-query';
import type { RuleValue } from '@raven/protocol';
import { useState } from 'react';
import { useAppForm } from '../../components/form.tsx';
import { useSay } from '../../components/toast.tsx';
import { useLatestChange, useReloadChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { plural } from '../../lib/format.ts';
import { color, font } from '../../theme/tokens.stylex.ts';

type Where = 'mine' | 'global';

const SAYS = [
  { value: 'skip', label: 'Skip in reviews' },
  { value: 'show', label: 'Always show' },
] as const;

const WHERE = [
  { value: 'mine', label: 'Yours, this repository' },
  { value: 'global', label: 'Yours, every repository' },
] as const;

export function RuleForm() {
  const { client } = useReviewContext();
  const reload = useReloadChange();
  const latest = useLatestChange();
  const say = useSay();
  const [failure, setFailure] = useState('');
  const add = useMutation({
    mutationFn: (rule: { pattern: string; value: RuleValue; scope: Where }) => client.call('rules.add', { dir: client.dir, ...rule }),
    // A rule changes what the review takes in: it is read again.
    onSuccess: reload,
  });
  const form = useAppForm({
    defaultValues: { pattern: '', value: 'skip' as RuleValue, scope: 'mine' as Where },
    onSubmit: async ({ value, formApi }) => {
      setFailure('');
      try {
        await add.mutateAsync({ ...value, pattern: value.pattern.trim() });
        formApi.reset();
        say(`Rule added. Skipped now: ${plural(latest()?.skipped.files ?? 0, 'file')}.`);
      } catch (error) {
        setFailure(error instanceof Error ? error.message : String(error));
      }
    },
  });

  return (
    <form
      aria-label="Add a rule"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <div {...stylex.props(styles.fields)}>
        <form.AppField name="pattern" validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'Give a pattern: server/gen/** or *.snap, for example.') }}>
          {(field) => <field.TextField label="Pattern" placeholder="server/gen/**   or   *.snap" code />}
        </form.AppField>
        <form.AppField name="value">{(field) => <field.ChoiceField label="What the rule says" choices={SAYS} />}</form.AppField>
        <form.AppField name="scope">{(field) => <field.ChoiceField label="Where the rule lives" choices={WHERE} />}</form.AppField>
        <form.AppForm>
          <form.Submit>Add rule</form.Submit>
        </form.AppForm>
      </div>
      {failure ? (
        <p role="alert" {...stylex.props(styles.failure)}>
          The rule was not added: {failure}
        </p>
      ) : null}
    </form>
  );
}

const styles = stylex.create({
  fields: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 8,
  },
  failure: { marginTop: 6, color: color.bad, fontSize: font.small },
});
