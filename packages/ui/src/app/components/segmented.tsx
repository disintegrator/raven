// A row of choices of which one is made: the two ways of listing the files, what a rule says.
import * as stylex from '@stylexjs/stylex';
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { color, font } from '../theme/tokens.stylex.ts';

export interface Choice<T extends string> {
  value: T;
  label: string;
  /** Shown when the pointer rests on it. */
  hint?: string;
  /** Its name in words, where its label is a sign or a short form: "Half the view" for "1/2". */
  name?: string;
}

export interface SegmentedProps<T extends string> {
  /** What is being chosen, for those who cannot see the row. Left out inside a field, whose label names it. */
  label?: string;
  value: T;
  onChange: (next: T) => void;
  choices: ReadonlyArray<Choice<T>>;
  size?: 'medium' | 'small';
  /** Each choice in the code font, as a pane's widths are. */
  mono?: boolean;
}

export function Segmented<T extends string>({ label, value, onChange, choices, size = 'medium', mono }: SegmentedProps<T>) {
  return (
    <SegmentedControl
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const chosen = choices.find((c) => c.value === next);
        if (chosen) onChange(chosen.value);
      }}
      {...stylex.props(styles.control, size === 'small' && styles.small)}
    >
      {choices.map((c, i) => (
        <SegmentedControlItem key={c.value} value={c.value} title={c.hint} aria-label={c.name} {...stylex.props(styles.item, i > 0 && styles.following, size === 'small' && styles.smallItem, mono && styles.mono)}>
          {c.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

const styles = stylex.create({
  control: {
    display: 'inline-flex',
    flexGrow: 0,
    flexShrink: 0,
    height: 26,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: 6,
    overflow: 'hidden',
  },
  small: { height: 22, fontSize: 12 },
  item: {
    display: 'inline-flex',
    alignItems: 'center',
    paddingInline: 11,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    color: { default: color.textMuted, ':hover': color.text, '[data-checked]': color.text },
    backgroundColor: { default: 'transparent', '[data-checked]': color.surface2 },
    fontWeight: { default: 400, '[data-checked]': 600 },
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: -2,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  smallItem: { paddingInline: 8 },
  mono: { paddingInline: 7, fontFamily: font.mono, fontSize: 11.5 },
  following: {
    borderInlineStartWidth: 1,
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: color.lineStrong,
  },
});
