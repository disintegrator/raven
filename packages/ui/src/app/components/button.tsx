// A button. How it behaves is ui-sdk's: it stays busy while what it started is still running, and
// says so to a screen reader. How it looks is here.
import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';
import { Button as Base } from '@ui-sdk/react/button';
import type { ComponentProps } from 'react';
import { color, control, font } from '../theme/tokens.stylex.ts';

export type ButtonLook = 'outline' | 'primary' | 'link';
export type ButtonSize = 'medium' | 'small';

export interface ButtonProps extends Omit<ComponentProps<typeof Base>, 'className' | 'style'> {
  look?: ButtonLook;
  size?: ButtonSize;
  /** For a button that is on or off, such as "Viewed": which it is. */
  pressed?: boolean;
  style?: StyleXStyles;
}

export function Button({ look = 'outline', size = 'medium', pressed, style, ...rest }: ButtonProps) {
  return <Base {...rest} aria-pressed={pressed} {...stylex.props(buttonStyles(look, size), pressed && styles.pressed, style)} />;
}

/** The look of a button, for a part that is one without being this component: a dialog's Close, a link. */
export const buttonStyles = (look: ButtonLook = 'outline', size: ButtonSize = 'medium') => [styles.base, looks[look], look === 'link' ? null : sizes[size]];

const styles = stylex.create({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: `calc(${control.gap} - 1px)`,
    flexGrow: 0,
    flexShrink: 0,
    whiteSpace: 'nowrap',
    cursor: { default: 'pointer', ':disabled': 'not-allowed', '[data-disabled]': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.5, '[data-disabled]': 0.5, '[data-pending]': 0.7 },
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  pressed: { backgroundColor: color.surface2, borderColor: color.accentText },
});

const looks = stylex.create({
  outline: {
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: control.radius,
    backgroundColor: { default: color.surface0, ':hover': color.surface2 },
  },
  primary: {
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.accent,
    borderRadius: control.radius,
    backgroundColor: color.accent,
    color: color.onAccent,
    fontWeight: 600,
  },
  link: {
    color: color.accentText,
    textDecorationLine: 'underline',
    textUnderlineOffset: 2,
    borderRadius: 4,
  },
});

const sizes = stylex.create({
  medium: { height: control.height, paddingInline: control.padding },
  small: { height: control.smallHeight, paddingInline: `calc(${control.padding} - 3px)`, fontSize: font.small },
});
