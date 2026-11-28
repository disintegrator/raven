// What a side trip says while it has nothing else to show: that it is being looked up, or why it
// could not be.
import * as stylex from '@stylexjs/stylex';
import type { ReactNode } from 'react';
import { color } from '../../theme/tokens.stylex.ts';

export function Notice({ children }: { children: ReactNode }) {
  return <p {...stylex.props(styles.notice)}>{children}</p>;
}

const styles = stylex.create({
  notice: {
    paddingBlock: 40,
    paddingInline: 20,
    color: color.textMuted,
    lineHeight: 1.6,
    textAlign: 'center',
  },
});
