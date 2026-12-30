// What the rules left out of the review, at the foot of the outline: each file under the reason it
// was skipped for, with a way to see it after all.
import * as stylex from '@stylexjs/stylex';
import { useMutation } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { ChangedFile } from '@raven/protocol';
import { decisionInWords, fileName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { useSay } from '../../components/toast.tsx';
import { useChange, useReloadChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { plural } from '../../lib/format.ts';
import { useOpenTrip } from '../trips/open.ts';
import { color, control, font } from '../../theme/tokens.stylex.ts';

const route = getRouteApi('/');

export function Skipped() {
  const { client, canvas } = useReviewContext();
  const { change } = useChange();
  const reload = useReloadChange();
  const navigate = route.useNavigate();
  const say = useSay();
  // A copy of somebody's review shows what they were shown: nothing more can be asked of it.
  const live = !client.shared;

  const byReason = new Map<string, ChangedFile[]>();
  for (const file of change.files) {
    if (file.disposition !== 'skipped') continue;
    const reason = decisionInWords(file.decidedBy);
    const files = byReason.get(reason);
    if (files) files.push(file);
    else byReason.set(reason, [file]);
  }

  // A look at the file in a side trip from your place, without making it part of the review.
  const openTrip = useOpenTrip();
  const peek = (path: string) => openTrip({ kind: 'place', path, line: 1, label: fileName(path) }, { root: canvas.view().place, pane: 'home' });

  const showOnce = useMutation({
    mutationFn: (path: string) => client.call('review.override', { changeSetId: change.id, path, value: 'show' }),
    // The file joins the review: the change is read again.
    onSuccess: async (_, path) => {
      await reload();
      say(`${fileName(path)} is shown for this review only.`);
    },
  });

  return (
    <Collapsible {...stylex.props(styles.shelf)}>
      <CollapsibleTrigger {...stylex.props(styles.trigger)}>
        {(state) => (
          <>
            <span {...stylex.props(styles.label)}>
              <span aria-hidden="true">{state.open ? '▾' : '▸'}</span> Skipped by rules
            </span>
            <span {...stylex.props(styles.tally)}>{plural(change.skipped.files, 'file')}</span>
          </>
        )}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        {[...byReason].map(([reason, files]) => (
          <section key={reason} aria-label={reason}>
            <h3 {...stylex.props(styles.reason)}>{reason}</h3>
            <ul>
              {files.map((file) => (
                <li key={file.path} {...stylex.props(styles.file)}>
                  <div {...stylex.props(styles.top)}>
                    <span title={file.path} {...stylex.props(styles.path)}>
                      {file.path}
                    </span>
                    <span {...stylex.props(styles.added)}>+{file.additions}</span>
                  </div>
                  <div {...stylex.props(styles.actions)}>
                    <Button look="link" aria-label={`Peek at ${file.path}`} onClick={() => peek(file.path)} style={styles.action}>
                      Peek
                    </Button>
                    {live ? (
                      <Button look="link" aria-label={`Show ${file.path} once`} onClick={() => showOnce.mutateAsync(file.path)} style={styles.action}>
                        Show once
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div {...stylex.props(styles.file)}>
          <Button size="small" onClick={() => void navigate({ search: (s) => ({ ...s, sheet: 'rules' as const }) })}>
            Edit rules
          </Button>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

const styles = stylex.create({
  shelf: {
    marginTop: 12,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
  },
  trigger: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: 8,
    width: '100%',
    paddingBlock: 6,
    paddingInline: 8,
    borderRadius: control.radius,
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: -2,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  label: { fontWeight: 600 },
  tally: { color: color.textMuted, fontFamily: font.mono, fontSize: font.tiny },
  reason: {
    paddingBlock: '8px 2px',
    paddingInline: 8,
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 400,
    lineHeight: 1.35,
  },
  file: { paddingBlock: 3, paddingInline: 8 },
  top: { display: 'flex', alignItems: 'baseline', gap: 8 },
  path: {
    flexGrow: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  added: { color: color.added, fontFamily: font.mono, fontSize: font.tiny },
  action: { fontSize: font.small },
  actions: { display: 'flex', gap: 10, marginTop: 1 },
});
