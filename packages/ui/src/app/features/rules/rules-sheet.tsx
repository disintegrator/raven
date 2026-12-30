// The rules for generated files: which are in effect, a way to add one and to take one away, and
// what they skip in this change. Open or not is in the address, so the sheet can be linked to.
import * as stylex from '@stylexjs/stylex';
import { useMutation, useSuspenseQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import type { Rule } from '@raven/protocol';
import { Suspense } from 'react';
import { decisionInWords, fileName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange, useReloadChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { rulesQuery } from '../../data/queries.ts';
import { count, plural } from '../../lib/format.ts';
import { usePending } from '../../lib/pending.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { RuleForm } from './rule-form.tsx';

const route = getRouteApi('/');

const WHERE: Record<Rule['scope'], string> = {
  mine: 'Yours, this repository',
  shared: 'Shared (.gitattributes)',
  global: 'Yours, every repository',
  review: 'This review',
};

export function RulesSheet() {
  const { sheet } = route.useSearch();
  const navigate = route.useNavigate();
  const [open, setOpen] = usePending(sheet === 'rules', (next) => navigate({ search: (s) => ({ ...s, sheet: next ? ('rules' as const) : undefined }) }));
  return (
    <Sheet
      title="Rules for generated files"
      about="Generated files are skipped unless a rule shows them. Rules are git attributes (review=show, review=skip, linguist-generated), so git matches the patterns and the same rules work anywhere."
      open={open}
      onClose={() => setOpen(false)}
    >
      <Suspense fallback={<p {...stylex.props(styles.muted)}>Reading the rules…</p>}>
        <Rules />
      </Suspense>
    </Sheet>
  );
}

function Rules() {
  const { client } = useReviewContext();
  const { change } = useChange();
  const reload = useReloadChange();
  const { data: rules } = useSuspenseQuery(rulesQuery(client));
  const live = !client.shared;
  const skipped = change.files.filter((f) => f.disposition === 'skipped');

  const remove = useMutation({
    mutationFn: (rule: Rule & { scope: 'mine' | 'global' }) => client.call('rules.remove', { dir: client.dir, scope: rule.scope, line: rule.line }),
    // A rule changes what the review takes in: it is read again.
    onSuccess: reload,
  });

  return (
    <>
      <p {...stylex.props(styles.muted, styles.spaced)}>
        Shared rules are read from the merge base ({change.mergeBase.slice(0, 10)}), so a change cannot hide its own files. Skipped now: {plural(change.skipped.files, 'file')},{' '}
        {plural(change.skipped.additions + change.skipped.deletions, 'line')}.
      </p>
      {change.rulesDelta.length ? (
        <p role="note" {...stylex.props(styles.warning)}>
          This change edits .gitattributes. If its edits applied, {plural(change.rulesDelta.length, 'file')} would change:{' '}
          {change.rulesDelta
            .slice(0, 5)
            .map((d) => `${fileName(d.path)} (${d.withChange})`)
            .join(', ')}
          {change.rulesDelta.length > 5 ? ', …' : ''}.
        </p>
      ) : null}

      <h3 {...stylex.props(styles.heading)}>Rules in effect, strongest first</h3>
      {rules.length ? (
        <table {...stylex.props(styles.table)}>
          <thead>
            <tr>
              <th {...stylex.props(styles.cell, styles.columnHead)}>Pattern</th>
              <th {...stylex.props(styles.cell, styles.columnHead)}>Says</th>
              <th {...stylex.props(styles.cell, styles.columnHead)}>Where it lives</th>
              <th {...stylex.props(styles.cell, styles.columnHead)} />
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={`${rule.file}:${rule.line}`}>
                <td {...stylex.props(styles.cell, styles.code)}>{rule.pattern}</td>
                <td {...stylex.props(styles.cell)}>
                  <Tag tone={rule.attribute === 'review' ? (rule.value === 'show' ? 'good' : 'warn') : 'generated'}>
                    {rule.attribute}
                    {rule.value === 'set' ? '' : rule.value === 'unset' ? ' (unset)' : `=${rule.value}`}
                  </Tag>
                </td>
                <td {...stylex.props(styles.cell)}>
                  {WHERE[rule.scope]}
                  <div {...stylex.props(styles.muted, styles.code)}>
                    {rule.file}:{rule.line}
                  </div>
                </td>
                <td {...stylex.props(styles.cell)}>
                  {live && (rule.scope === 'mine' || rule.scope === 'global') ? (
                    <Button look="link" aria-label={`Remove the rule for ${rule.pattern}`} onClick={() => remove.mutateAsync({ ...rule, scope: rule.scope as 'mine' | 'global' })}>
                      Remove
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p {...stylex.props(styles.muted)}>No rules mention review or linguist-generated.</p>
      )}

      {live ? (
        <>
          <h3 {...stylex.props(styles.heading)}>Add a rule</h3>
          <RuleForm />
        </>
      ) : (
        <p {...stylex.props(styles.muted, styles.spaced)}>These are the rules as they applied when this review was shared.</p>
      )}
      <p {...stylex.props(styles.muted, styles.spaced)}>
        Your rules go to .git/info/attributes (this repository, every worktree) or your global attributes file. To share one, add the same line to .gitattributes in a pull request; it takes effect
        once it reaches the base branch.
      </p>

      <h3 {...stylex.props(styles.heading)}>Skipped in this change ({count(skipped.length)})</h3>
      <table {...stylex.props(styles.table)}>
        <tbody>
          {skipped.map((file) => (
            <tr key={file.path}>
              <td {...stylex.props(styles.cell, styles.code)}>{file.path}</td>
              <td {...stylex.props(styles.cell, styles.muted)}>{decisionInWords(file.decidedBy)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

const styles = stylex.create({
  muted: { color: color.textMuted },
  spaced: { maxWidth: '78ch', marginTop: 8, lineHeight: 1.55 },
  warning: {
    marginBlock: 8,
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: panel.radius,
    backgroundColor: `color-mix(in srgb, ${color.warn} 16%, transparent)`,
    fontSize: font.small,
    lineHeight: 1.5,
  },
  heading: { marginBlock: '14px 6px', fontSize: font.size, fontWeight: 600 },
  table: { width: '100%', borderCollapse: 'collapse' },
  cell: {
    paddingBlock: 4,
    paddingInline: 8,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    textAlign: 'left',
    verticalAlign: 'baseline',
  },
  columnHead: {
    borderTopWidth: 0,
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
  },
  code: { fontFamily: font.mono, fontSize: font.codeSize },
});
