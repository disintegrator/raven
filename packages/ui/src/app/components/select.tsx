// A choice of one from a list that opens: the agent to send comments to. How it behaves is ui-sdk's;
// the list shows in the browser's top layer, beside its button.
import * as stylex from '@stylexjs/stylex';
import { Select as Base, SelectContent, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { color, control, font, panel } from '../theme/tokens.stylex.ts';
import type { Choice } from './segmented.tsx';

export interface SelectProps<T extends string> {
  label: string;
  value: T;
  onChange: (next: T) => void;
  choices: ReadonlyArray<Choice<T>>;
}

export function Select<T extends string>({ label, value, onChange, choices }: SelectProps<T>) {
  return (
    <Base
      value={value}
      onValueChange={(next) => {
        const chosen = choices.find((c) => c.value === next);
        if (chosen) onChange(chosen.value);
      }}
    >
      <SelectLabel {...stylex.props(styles.label)}>{label}</SelectLabel>
      <SelectTrigger {...stylex.props(styles.trigger)}>
        <SelectValue />
        <span aria-hidden="true" {...stylex.props(styles.caret)}>
          ▾
        </span>
      </SelectTrigger>
      <SelectContent sideOffset={4} {...stylex.props(styles.list)}>
        {choices.map((c) => (
          <SelectItem key={c.value} value={c.value} {...stylex.props(styles.item)}>
            {c.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Base>
  );
}

const styles = stylex.create({
  label: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
  },
  trigger: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    height: control.height,
    paddingInline: `calc(${control.padding} - 2px)`,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: control.radius,
    backgroundColor: color.surface1,
    color: color.text,
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  caret: { color: color.textMuted, fontSize: font.tiny },
  list: {
    minWidth: 'var(--anchor-width)',
    maxHeight: 'var(--available-height)',
    margin: 0,
    paddingBlock: 4,
    paddingInline: 0,
    overflow: 'auto',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: panel.radius,
    backgroundColor: color.surface0,
    color: color.text,
    boxShadow: color.shadow,
  },
  item: {
    paddingBlock: 4,
    paddingInline: 10,
    cursor: 'pointer',
    backgroundColor: { default: 'transparent', '[data-highlighted]': color.surface2 },
    fontWeight: { default: 400, '[data-selected]': 600 },
  },
});
