// A word or two that says what something is: what a rule sets, how a file stands.
import * as stylex from '@stylexjs/stylex';
import type { ReactNode } from 'react';
import { color, font, panel } from '../theme/tokens.stylex.ts';

export type TagTone = 'plain' | 'good' | 'warn' | 'bad' | 'generated' | 'note';

/** small: inside a button. */
export function Tag({ tone = 'plain', small, title, children }: { tone?: TagTone; small?: boolean; title?: string; children: ReactNode }) {
  return (
    <span title={title} {...stylex.props(styles.tag, small && styles.small, tones[tone])}>
      {children}
    </span>
  );
}

const styles = stylex.create({
  tag: {
    display: 'inline-flex',
    alignItems: 'center',
    flexGrow: 0,
    flexShrink: 0,
    height: `calc(${font.tiny} + 8px)`,
    borderRadius: `min(${panel.radius}, 3px)`,
    paddingInline: 6,
    fontFamily: font.ui,
    fontSize: font.tiny,
    fontWeight: 600,
    lineHeight: 1,
    whiteSpace: 'nowrap',
  },
  small: { height: `calc(${font.tiny} + 6px)`, fontSize: `calc(${font.tiny} - 0.5px)` },
});

const tones = stylex.create({
  plain: { backgroundColor: color.surface2, color: color.textMuted },
  good: { backgroundColor: `color-mix(in srgb, ${color.ok} 18%, transparent)`, color: color.ok },
  warn: { backgroundColor: `color-mix(in srgb, ${color.warn} 20%, transparent)`, color: color.warn },
  bad: { backgroundColor: `color-mix(in srgb, ${color.bad} 18%, transparent)`, color: color.bad },
  generated: { backgroundColor: 'color-mix(in srgb, #a890d5 18%, transparent)', color: '#a890d5' },
  // What explains the code, as against what the reviewer says about it.
  note: { backgroundColor: `color-mix(in srgb, ${color.note} 22%, transparent)`, color: color.note },
});
