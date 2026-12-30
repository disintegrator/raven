// The review. What should outlast a reload, or reach somebody in a link, is in the address: the
// file that is open (or the tree of another panel worked in), the unit of it in focus, the view the reviewer chose for its code, how the files
// are listed, what the change takes in, the sheet that is shown, the line of inquiry walked, and
// whether the code shows its history.
import * as stylex from '@stylexjs/stylex';
import { createFileRoute, stripSearchParams, useRouter, type ErrorComponentProps } from '@tanstack/react-router';
import { Button } from '../components/button.tsx';
import { loadChange } from '../data/load.ts';
import { readCanvas } from '../features/canvas/record.ts';
import { ReviewScreen } from '../features/screen.tsx';
import { color, font, panel } from '../theme/tokens.stylex.ts';

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

const VIEWS = ['focus', 'diff', 'file'] as const;

/** The sheets that can be open over the review. */
const SHEETS = ['rules', 'servers', 'comments'] as const;

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>) => ({
    file: text(search.file),
    unit: text(search.unit),
    /**
     * The view the reviewer chose for a file's code: its changes with what an agent folded away, its
     * changes, or every line. Not there until they choose: the review then opens in the view an
     * agent asked for, else the one their settings name (decision 0016).
     */
    view: VIEWS.find((view) => view === search.view),
    mode: search.mode === 'files' ? ('files' as const) : ('outline' as const),
    scope: search.scope === 'committed' ? ('committed' as const) : ('all' as const),
    sheet: SHEETS.find((sheet) => sheet === search.sheet),
    /** The line of inquiry being walked: the outline marks it, and a note of the reviewer's own goes on it. */
    inquiry: text(search.inquiry),
    /**
     * Your place, when it is a tree that starts from a panel rather than a file: its root's id, which
     * begins with a slash (decision 0018). A file chosen clears it.
     */
    tree: text(search.tree),
    /** Which commit last changed each line the change keeps or removes, and where removed code came from. On unless turned off. */
    history: search.history !== false,
  }),
  search: { middlewares: [stripSearchParams({ mode: 'outline', scope: 'all', history: true })] },
  loaderDeps: ({ search }) => ({ scope: search.scope }),
  // The canvas kept with the review comes with it, the first time: the files open, the side trips from each.
  loader: async ({ context, deps }) => {
    await loadChange(context, deps.scope);
    await readCanvas(context, deps.scope);
  },
  // There is nothing else to show while the review opens, so this shows at once.
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: Opening,
  errorComponent: CouldNotOpen,
  component: ReviewScreen,
});

function Opening() {
  return (
    <div role="status" {...stylex.props(styles.state)}>
      <h1 {...stylex.props(styles.title)}>Opening the review…</h1>
    </div>
  );
}

function CouldNotOpen({ error }: ErrorComponentProps) {
  const router = useRouter();
  const { queryClient } = Route.useRouteContext();
  return (
    <div role="alert" {...stylex.props(styles.state)}>
      <h1 {...stylex.props(styles.title)}>The review could not open</h1>
      <p {...stylex.props(styles.why)}>{error instanceof Error ? error.message : String(error)}</p>
      <Button
        onClick={async () => {
          await queryClient.resetQueries();
          await router.invalidate();
        }}
      >
        Try again
      </Button>
    </div>
  );
}

const styles = stylex.create({
  state: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 8,
    paddingBlock: 10,
    paddingInline: panel.inset,
  },
  title: { fontSize: font.title, fontWeight: 600, lineHeight: 1.3 },
  why: { color: color.textMuted, maxWidth: '78ch' },
});
