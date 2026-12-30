// A band under the header that says something of the review as a whole, with what can be done
// about it: the base it is against, a command waiting for its answer, whose copy it is.
import * as stylex from '@stylexjs/stylex';
import type { ReactNode } from 'react';
import { color, font, panel } from '../theme/tokens.stylex.ts';

export interface BarProps {
  /** What the band is about, for those who cannot see it. */
  label: string;
  /** warn: something waits on the reviewer. */
  tone?: 'plain' | 'warn';
  children: ReactNode;
}

export function Bar({ label, tone = 'plain', children }: BarProps) {
  return (
    <div role="group" aria-label={label} {...stylex.props(styles.bar, tone === 'warn' && styles.warn)}>
      {children}
    </div>
  );
}

const styles = stylex.create({
  bar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    rowGap: 6,
    columnGap: 10,
    marginTop: 8,
    paddingBlock: 6,
    paddingInline: 10,
    borderRadius: panel.radius,
    backgroundColor: `color-mix(in srgb, ${color.accentText} 10%, transparent)`,
    fontSize: font.small,
    lineHeight: 1.45,
  },
  warn: { backgroundColor: `color-mix(in srgb, ${color.warn} 14%, transparent)` },
});
