// The button that marks a file or a unit as viewed, and says when it is.
import * as stylex from '@stylexjs/stylex';
import { Button } from '../../components/button.tsx';
import { color } from '../../theme/tokens.stylex.ts';

export interface ViewedButtonProps {
  viewed: boolean;
  /** What it says while not viewed: "Mark file viewed", "Mark viewed". */
  label: string;
  title?: string;
  onClick: () => Promise<unknown>;
}

export function ViewedButton({ viewed, label, title, onClick }: ViewedButtonProps) {
  return (
    <Button size="small" pressed={viewed} title={title} onClick={onClick} style={viewed ? styles.on : styles.off}>
      {viewed ? 'Viewed' : label}
    </Button>
  );
}

const styles = stylex.create({
  off: { paddingInline: 8 },
  on: {
    paddingInline: 8,
    borderColor: 'transparent',
    backgroundColor: `color-mix(in srgb, ${color.accentText} 20%, transparent)`,
    color: color.accentText,
    fontWeight: 600,
  },
});
