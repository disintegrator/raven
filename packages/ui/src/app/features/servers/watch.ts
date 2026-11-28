// How the language servers of the change stand, asked again while that is worth knowing: soon while
// one starts or reads the project (and just after they were started), less often while their sheet
// is open, and otherwise not at all. A copy of somebody's review has no servers to ask.
import { useQuery } from '@tanstack/react-query';
import type { LspStatus } from '@raven/protocol';
import { isMoving } from '../../../model/servers.ts';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { serversQuery } from '../../data/queries.ts';

const MOVING_MS = 2000;
const OPEN_MS = 5000;

/** The servers' standing. Only one part asks with `watch`: the header, which is always there. */
export function useServers(watch?: { sheetOpen: boolean }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  return useQuery({
    ...serversQuery(client, change.id),
    enabled: !client.shared,
    refetchInterval: watch ? (query) => askAgain(query.state, watch.sheetOpen) : false,
  });
}

function askAgain(state: { data: LspStatus | null | undefined; dataUpdateCount: number }, sheetOpen: boolean): number | false {
  const status = state.data;
  if (!status) return false;
  // The first answer is the one that started them.
  const moving = state.dataUpdateCount === 1 || status.servers.some(isMoving);
  return moving ? MOVING_MS : sheetOpen ? OPEN_MS : false;
}
