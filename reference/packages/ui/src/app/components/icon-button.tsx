// A button that is one sign: × to close a pane, « to fold the outline away. Its name is said in
// words (`aria-label`), and what it does when the pointer rests on it (`title`).
import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';
import { Button as Base } from '@ui-sdk/react/button';
import type { ComponentProps } from 'react';
import { color, control, font } from '../theme/tokens.stylex.ts';

export interface IconButtonProps extends Omit<ComponentProps<typeof Base>, 'className' | 'style' | 'aria-label'> {
  'aria-label': string;
  style?: StyleXStyles;
}

export function IconButton({ style, ...rest }: IconButtonProps) {
  return <Base {...rest} {...stylex.props(styles.button, style)} />;
}

const styles = stylex.create({
  button: {
    display: 'inline-grid',
    placeItems: 'center',
    flexGrow: 0,
    flexShrink: 0,
    width: control.smallHeight,
    height: control.smallHeight,
    borderRadius: control.radius,
    color: { default: color.textMuted, ':hover': color.text },
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
    fontSize: `calc(${font.small} + 4px)`,
    lineHeight: 1,
    cursor: 'pointer',
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
});
