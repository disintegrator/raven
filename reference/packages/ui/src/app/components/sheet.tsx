// A sheet: something to read or settle over the review, such as the rules for generated files. It
// covers the app and not the page the app is in, which in Paseo is Paseo's.
import * as stylex from '@stylexjs/stylex';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog';
import { HotkeysProvider } from '@tanstack/react-hotkeys';
import { useId, type ReactNode } from 'react';
import { color, font, panel } from '../theme/tokens.stylex.ts';
import { buttonStyles } from './button.tsx';

export interface SheetProps {
  title: string;
  /** What the sheet is for, in a sentence, under its title. */
  about?: ReactNode;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Sheet({ title, about, open, onClose, children }: SheetProps) {
  const scope = `sheet-${useId()}`;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      // Focus stays in the sheet, and the page around the app stays usable.
      modal="trap-focus"
    >
      <DialogBackdrop {...stylex.props(styles.backdrop)} />
      <DialogContent inline {...stylex.props(styles.sheet)}>
        {/* While a sheet is open, the keys of the review behind it do nothing. */}
        <HotkeysProvider scope={scope} exclusive>
          <header {...stylex.props(styles.head)}>
            <DialogTitle {...stylex.props(styles.title)}>{title}</DialogTitle>
            <DialogClose {...stylex.props(buttonStyles('outline', 'small'))}>Close</DialogClose>
          </header>
          {about ? <DialogDescription {...stylex.props(styles.about)}>{about}</DialogDescription> : null}
          {children}
        </HotkeysProvider>
      </DialogContent>
    </Dialog>
  );
}

const styles = stylex.create({
  backdrop: {
    position: 'absolute',
    inset: 0,
    zIndex: 60,
    backgroundColor: 'rgba(0,0,0,.45)',
  },
  sheet: {
    position: 'absolute',
    zIndex: 61,
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: 'min(860px, calc(100% - 32px))',
    maxHeight: '88%',
    overflow: 'auto',
    margin: 0,
    paddingBlock: '16px 18px',
    paddingInline: `calc(${panel.inset} + 4px)`,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.lineStrong,
    borderRadius: panel.radius,
    backgroundColor: color.surface0,
    color: color.text,
    boxShadow: color.shadow,
  },
  head: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 8,
  },
  title: { fontSize: `calc(${font.size} + 3px)`, fontWeight: 650 },
  about: { maxWidth: '78ch', lineHeight: 1.55 },
});
