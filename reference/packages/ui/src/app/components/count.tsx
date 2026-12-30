// A number beside a label: how many files a rule skips, how many comments wait.
import * as stylex from '@stylexjs/stylex';
import { color, font, panel } from '../theme/tokens.stylex.ts';

export function Count({ value, title }: { value: number; title: string }) {
  return (
    <span title={title} {...stylex.props(styles.count)}>
      {value}
    </span>
  );
}

const styles = stylex.create({
  count: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 18,
    height: `calc(${font.tiny} + 7px)`,
    borderRadius: `min(${panel.radius}, 3px)`,
    paddingInline: 5,
    backgroundColor: color.surface3,
    fontSize: font.tiny,
  },
});
