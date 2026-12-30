// Reading the canvas kept with the review, once, as the review opens: the files that were open, the
// side trips from each, and where the reviewer was. The route waits for it, so the screen is drawn
// with it the first time. A record that cannot be read (it may be from a newer raven) is refused,
// and the page then keeps its canvas to itself: it must not save over what it could not read.
import type { ReviewContext } from '../../context.ts';
import { changeQuery, type Scope } from '../../data/queries.ts';

export async function readCanvas({ client, queryClient, canvas }: ReviewContext, scope: Scope): Promise<void> {
  if (!canvas.unread) return;
  const change = queryClient.getQueryData(changeQuery(client, scope).queryKey);
  if (!change) return;
  const shown = new Set(change.files.filter((f) => f.disposition === 'shown').map((f) => f.path));
  try {
    canvas.restore(await client.call('canvas.get', { changeSetId: change.id }), shown);
  } catch {
    canvas.refuse();
  }
}
