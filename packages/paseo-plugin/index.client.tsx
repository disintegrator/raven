import type { PluginClientContext } from '@getpaseo/plugin/client';
import { ReviewPanel } from './client/panel.tsx';

export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addWorkspacePanel({ id: 'review', title: 'Review', icon: 'GitPullRequest', Component: ReviewPanel }),
    client.addCommandCenterItem({
      id: 'open-review',
      title: 'Review this change',
      icon: 'GitPullRequest',
      context: 'workspace',
      onSelect({ openPanel }) {
        openPanel('review');
      },
    }),
    client.addSlashCommand({
      name: 'review',
      description: 'Open the review of this workspace',
      argumentHint: '',
      context: 'workspace',
      onSubmit({ openPanel }) {
        openPanel('review');
      },
    }),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
