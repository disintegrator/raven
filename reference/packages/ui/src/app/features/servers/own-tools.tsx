// The person's answer about the repository's own installed tools: asked for when a server of this
// change is among them, and always there to give or take back. It holds for the repository.
import * as stylex from '@stylexjs/stylex';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { LspStatus } from '@raven/protocol';
import { useState } from 'react';
import { listed, ownTools } from '../../../model/servers.ts';
import { Button } from '../../components/button.tsx';
import { useSay } from '../../components/toast.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { serversQuery } from '../../data/queries.ts';
import { refreshLookups } from '../trips/lookups.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';

const RISK =
  "Such a server is a program that the repository's dependencies chose, and a pull request can change which one gets installed. Allow it for repositories whose dependencies you trust.";

export function OwnTools({ status }: { status: LspStatus }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const queryClient = useQueryClient();
  const say = useSay();
  const servers = serversQuery(client, change.id);
  // The button that was pressed goes (Allow becomes Stop allowing), and the focus with it: the one
  // that takes its place takes the focus, so that the keyboard stays in the sheet.
  const [answered, setAnswered] = useState(false);
  const takeFocus = (button: HTMLButtonElement | null) => {
    if (button && answered && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus();
  };
  const answer = useMutation({
    mutationFn: (allowed: boolean) => client.call('lsp.trust', { changeSetId: change.id, allowed }),
    onSuccess: async (now) => {
      setAnswered(true);
      queryClient.setQueryData(servers.queryKey, now);
      // Panes that were told "not allowed" are asked again, and those that had a server no longer do.
      void refreshLookups(queryClient, change.id);
      await queryClient.invalidateQueries({ queryKey: servers.queryKey });
    },
    onError: (error) => say(error instanceof Error ? error.message : String(error)),
  });
  const give = (allowed: boolean) => () => answer.mutateAsync(allowed).catch(() => {});

  const trust = status.trust;
  const scope = `Your answer is for the repository: it holds in every worktree of ${trust.repository}, and is kept on this machine.`;
  if (trust.allowed) {
    return (
      <>
        <p {...stylex.props(styles.spaced)}>
          {trust.by === 'settings' ? 'Allowed by trust in the settings file. ' : `Allowed, in every worktree of ${trust.repository}. `}
          When no server for a language is on the PATH, one that this repository's dependencies installed is run.
        </p>
        {trust.by === 'choice' ? (
          <Button ref={takeFocus} size="small" onClick={give(false)} style={styles.below}>
            Stop allowing
          </Button>
        ) : null}
      </>
    );
  }
  const offers = ownTools(status);
  if (!offers.length) {
    return (
      <>
        <p {...stylex.props(styles.spaced)}>
          Not allowed. A language server that this repository's dependencies installed, in node_modules or a Python virtual environment, is not run. No server of this change is waiting
          on that. {scope}
        </p>
        <Button ref={takeFocus} size="small" onClick={give(true)} style={styles.below}>
          Allow this repository's tools
        </Button>
      </>
    );
  }
  return (
    <div role="group" aria-label="Allow this repository's tools?" data-ask="" {...stylex.props(styles.ask)}>
      <p>
        <b>This repository has its own {listed(offers)}, and it has not been run.</b>
      </p>
      <p>{RISK}</p>
      <p {...stylex.props(styles.muted)}>{scope}</p>
      <Button ref={takeFocus} look="primary" onClick={give(true)} style={styles.below}>
        Allow this repository's tools
      </Button>
    </div>
  );
}

const styles = stylex.create({
  spaced: { maxWidth: '78ch', lineHeight: 1.55 },
  below: { marginTop: 4 },
  muted: { color: color.textMuted },
  ask: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 6,
    marginBlock: 8,
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: panel.radius,
    backgroundColor: `color-mix(in srgb, ${color.warn} 16%, transparent)`,
    fontSize: font.small,
    lineHeight: 1.5,
  },
});
