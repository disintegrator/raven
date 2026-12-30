// The bases a change can be reviewed against, in words: what the review is against and what that
// leaves in or out, when there is a choice to make, or a base that could not be used.
import type { BaseOption, ChangeSetSummary } from '@raven/protocol';

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface BasesInWords {
  /** Why the host's base could not be used. */
  note?: string;
  /** What the review is against, and what that means, when there is a choice. */
  text: string;
  /** The bases it could be against instead. */
  others: BaseOption[];
}

/** Undefined when there is nothing to say: one base, and the one asked for. */
export function basesInWords(s: Pick<ChangeSetSummary, 'baseOptions' | 'baseNote'>): BasesInWords | undefined {
  const options = s.baseOptions;
  const current = options.find((o) => o.current);
  const others = options.filter((o) => !o.current);
  if (!s.baseNote && !(current && others.length)) return undefined;
  const fallback = options.find((o) => o.kind === 'default');
  const unmerged = others.find((o) => o.kind === 'requested' && !o.onDefault) ?? others.find((o) => o.kind === 'parent' && !o.onDefault);
  let text = '';
  if (current && others.length) {
    if (current.kind === 'default' && unmerged) {
      text = `${capital(unmerged.why)} is ${unmerged.ref}, which is not in ${current.ref} yet. This review against ${current.ref} includes the work on that branch too.`;
    } else {
      text = `This review is against ${current.ref}, ${current.why}${fallback && !current.onDefault ? `, which is not in ${fallback.ref} yet` : ''}.`;
      if (current.kind === 'requested' || current.kind === 'parent') text += ' It shows only the work on this branch.';
    }
  }
  return { ...(s.baseNote ? { note: s.baseNote } : {}), text, others };
}
