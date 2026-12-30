// The frame every screen of the app is in: its font and colours, and the keys.
import * as stylex from '@stylexjs/stylex';
import { HotkeysProvider } from '@tanstack/react-hotkeys';
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import type { ReviewContext } from '../context.ts';
import { appHotkeys } from '../hotkeys.ts';
import { color, font } from '../theme/tokens.stylex.ts';

export const Route = createRootRouteWithContext<ReviewContext>()({
  component: Frame,
});

function Frame() {
  const { host } = Route.useRouteContext();
  return (
    // A key works while the focus is in the app, and nowhere else: in Paseo the rest of the page is Paseo's.
    <HotkeysProvider appHotkeys={appHotkeys} defaultOptions={{ hotkey: { target: host } }}>
      <div {...stylex.props(styles.frame)}>
        <Outlet />
      </div>
    </HotkeysProvider>
  );
}

const styles = stylex.create({
  frame: {
    position: 'absolute',
    inset: 0,
    display: 'grid',
    gridTemplateRows: 'auto minmax(0, 1fr)',
    overflow: 'hidden',
    // The header lays itself out by how wide the app is, not the page.
    containerType: 'inline-size',
    backgroundColor: color.surface1,
    color: color.text,
    fontFamily: font.ui,
    fontSize: font.size,
    lineHeight: 1.45,
    WebkitFontSmoothing: 'antialiased',
  },
});
