// A pane's count of the lines of inquiry that start from it, shown once there is more than one. It
// opens the map, where they can all be seen.
import * as stylex from '@stylexjs/stylex';
import { Button } from '../../components/button.tsx';
import { useReviewContext } from '../../data/context.ts';
import { font } from '../../theme/tokens.stylex.ts';

/** `of` names the pane, so that each count has a name of its own. */
export function Forks({ n, of }: { n: number; of: string }) {
  const { canvas } = useReviewContext();
  if (n < 2) return null;
  return (
    <Button look="link" title="Lines of inquiry that start at this pane. Opens the map (m)" aria-label={`${n} lines from here, at ${of}`} data-forks="" onClick={() => canvas.toggleMap(true)} style={styles.forks}>
      {n} lines from here
    </Button>
  );
}

const styles = stylex.create({
  forks: { fontSize: font.small },
});
