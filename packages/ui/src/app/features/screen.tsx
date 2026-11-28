// The review's screen: the header, and under it the canvas, with the outline pinned at its left
// beside the files open and their side trips; the sheets over them, and what is said at their foot.
// The canvas's walk of a line of inquiry, and find in the open file, reach every part.
// Once the review is answered, what became of it.
import * as stylex from '@stylexjs/stylex';
import { Toasts } from '../components/toast.tsx';
import { color } from '../theme/tokens.stylex.ts';
import { Ending } from './answer/ending.tsx';
import { CommentsSheet } from './comments/comments-sheet.tsx';
import { Canvas } from './canvas/canvas.tsx';
import { WalkOnCanvas } from './canvas/walk.tsx';
import { Header } from './header/header.tsx';
import { FindProvider } from './place/find.tsx';
import { RulesSheet } from './rules/rules-sheet.tsx';
import { ServersSheet } from './servers/servers-sheet.tsx';

export function ReviewScreen() {
  return (
    <Ending>
      <Toasts>
        <WalkOnCanvas>
          <FindProvider>
            <Header />
            <div {...stylex.props(styles.canvas)}>
              <Canvas />
            </div>
          </FindProvider>
          <RulesSheet />
          <ServersSheet />
          <CommentsSheet />
        </WalkOnCanvas>
      </Toasts>
    </Ending>
  );
}

const styles = stylex.create({
  canvas: {
    display: 'flex',
    minWidth: 0,
    minHeight: 0,
    backgroundColor: color.surface0,
  },
});
