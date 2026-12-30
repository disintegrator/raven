// A line at the foot of the app that says what just happened, and goes after a few seconds. Any part
// can say something (useSay). How it is announced and dismissed is ui-sdk's. ui-sdk shows it in the
// browser's top layer, placed against the window; it is placed against the app instead, through an
// anchor that covers the app: in Paseo the window is Paseo's.
import * as stylex from '@stylexjs/stylex';
import { createToaster, Toast, ToastRegion, ToastTitle } from '@ui-sdk/react/toast';
import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { color, panel } from '../theme/tokens.stylex.ts';

type Say = (text: string) => void;

const SayContext = createContext<Say>(() => {});

/** What a part calls to say something. */
export const useSay = (): Say => useContext(SayContext);

/** Holds the screen's parts, and shows what they say over the foot of the app. */
export function Toasts({ children }: { children: ReactNode }) {
  const [toaster] = useState(() => createToaster<ReactNode>({ duration: 3800 }));
  const [say] = useState(() => (text: string) => {
    // One thing is said at a time: the newest takes the place of what was there.
    toaster.dismiss();
    toaster(text);
  });
  // An anchor's name is the page's, not the app's: each app has its own.
  const anchor = `--raven-toasts-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <SayContext.Provider value={say}>
      {children}
      <div aria-hidden="true" {...stylex.props(styles.anchor, styles.named(anchor))} />
      <ToastRegion toaster={toaster} side="bottom" align="center" maxVisible={1} shortcut={null} {...stylex.props(styles.region, styles.placed(anchor))}>
        {() => (
          <Toast {...stylex.props(styles.toast)}>
            <ToastTitle />
          </Toast>
        )}
      </ToastRegion>
    </SayContext.Provider>
  );
}

const styles = stylex.create({
  anchor: {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
  },
  named: (name: string) => ({ anchorName: name }),
  placed: (name: string) => ({ positionAnchor: name }),
  region: {
    position: 'fixed',
    left: 'anchor(left)',
    right: 'anchor(right)',
    top: 'auto',
    bottom: 'calc(anchor(bottom) + 16px)',
    width: 'auto',
    height: 'auto',
    margin: 0,
    padding: 0,
    borderWidth: 0,
    translate: 'none',
    overflow: 'visible',
    backgroundColor: 'transparent',
    pointerEvents: 'none',
  },
  toast: {
    width: 'fit-content',
    maxWidth: 'min(680px, 92%)',
    marginInline: 'auto',
    paddingBlock: 8,
    paddingInline: 14,
    borderRadius: panel.radius,
    backgroundColor: color.text,
    color: color.surface0,
    lineHeight: 1.4,
    boxShadow: color.shadow,
    pointerEvents: 'auto',
  },
});
