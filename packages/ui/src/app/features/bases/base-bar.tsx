// Shown when the change could be reviewed against more than one base (a pull request into another
// branch, a branch built on unmerged work), or when the host's base could not be used: what the
// review is against, and a way to review it against another.
import * as stylex from '@stylexjs/stylex';
import { useMutation } from '@tanstack/react-query';
import type { BaseOption } from '@raven/protocol';
import { basesInWords } from '../../../model/bases.ts';
import { Bar } from '../../components/bar.tsx';
import { Button } from '../../components/button.tsx';
import { useSay } from '../../components/toast.tsx';
import { useChange, useLatestChange, useReloadChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { count, plural } from '../../lib/format.ts';
import { color, font } from '../../theme/tokens.stylex.ts';

const totals = (t: BaseOption['total']) => `${plural(t.files, 'file')}, +${count(t.additions)} −${count(t.deletions)}`;

export function BaseBar() {
  const { client } = useReviewContext();
  const { change } = useChange();
  const reload = useReloadChange();
  const latest = useLatestChange();
  const say = useSay();
  // A copy of somebody's review is against the base they chose.
  const live = !client.shared;
  const choose = useMutation({
    mutationFn: (base: BaseOption) => client.call('review.setBase', { changeSetId: change.id, base: base.ref }),
    // Another base is another change: it is read again, under the host's new name for it.
    onSuccess: async () => {
      await reload();
      const now = latest();
      if (now) say(`Reviewing against ${now.baseRef}: ${totals(now.total)}.`);
    },
    onError: (error) => say(error instanceof Error ? error.message : String(error)),
  });

  const words = basesInWords(change);
  if (!words) return null;
  return (
    <Bar label="Base of the review">
      {words.note ? <span {...stylex.props(styles.note)}>{words.note}</span> : null}
      {words.text ? <span>{words.text}</span> : null}
      {live
        ? words.others.map((base) => (
            <Button key={base.ref} size="small" title={`${base.ref} is ${base.why}`} onClick={() => choose.mutateAsync(base).catch(() => {})}>
              Review against {base.ref}
              <span {...stylex.props(styles.totals)}>{totals(base.total)}</span>
            </Button>
          ))
        : null}
    </Bar>
  );
}

const styles = stylex.create({
  note: { flexBasis: '100%', color: color.warn },
  totals: { color: color.textMuted, fontSize: font.tiny },
});
