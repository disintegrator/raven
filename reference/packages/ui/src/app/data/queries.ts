// What the app reads from its host, each as a query: a key to keep the answer under, and how to ask.
// A component that needs one reads it with useSuspenseQuery; the route has asked by then.
import { queryOptions } from '@tanstack/react-query';
import type { MethodOutput, PaneTarget, PreciseAnswer } from '@raven/protocol';
import { placeLines, walkLines } from '@raven/protocol/capture';
import type { ReviewClient } from '../../client.ts';

/** Everything since the base, uncommitted work included, or committed work only. */
export type Scope = 'all' | 'committed';

export const changeQuery = (client: ReviewClient, scope: Scope) =>
  queryOptions({ queryKey: ['change', scope], queryFn: () => client.openChange(scope) });

export const segmentsQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({ queryKey: ['segments', changeSetId], queryFn: async () => (await client.call('segments.list', { changeSetId })).segments });

export const reviewQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({ queryKey: ['review', changeSetId], queryFn: () => client.call('review.get', { changeSetId }) });

/** One file of the change as it is drawn: both its texts, what changed in them, and its units. Not read until the file is shown. */
export const fileQuery = (client: ReviewClient, changeSetId: string, path: string) =>
  queryOptions({ queryKey: ['file', changeSetId, path], queryFn: () => client.call('file.get', { changeSetId, path }) });

/** A Mermaid diagram from Markdown, as the engine drew it: its SVG, or why it was not drawn. A diagram is drawn once for its source. */
export const diagramQuery = (client: ReviewClient, changeSetId: string, source: string) =>
  queryOptions({ queryKey: ['diagram', source], queryFn: () => client.call('diagram.draw', { changeSetId, source }), staleTime: Infinity });

export const rulesQuery = (client: ReviewClient) =>
  queryOptions({ queryKey: ['rules'], queryFn: async () => (await client.call('rules.list', { dir: client.dir })).rules });

/**
 * How the language servers of the change stand. The first time it is asked for a change, they are
 * started too. Null where the host has none, or the change has gone: lookups are then text searches.
 */
export const serversQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({
    queryKey: ['servers', changeSetId],
    queryFn: async ({ client: cache, queryKey }) => {
      const start = !cache.getQueryState(queryKey)?.dataUpdatedAt;
      return client.call('lsp.status', { changeSetId, ...(start ? { start: true } : {}) }).catch(() => null);
    },
  });

/** Where the review's answer stands, on a host where a command can ask for it. */
export const answerQuery = (client: ReviewClient) =>
  queryOptions({ queryKey: ['answer'], queryFn: () => client.answers!.state(), enabled: !!client.answers });

/** The comments not sent yet, and the same as Markdown. Read afresh each time they are shown. */
export const feedbackQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({ queryKey: ['feedback', changeSetId], queryFn: () => client.call('feedback.preview', { changeSetId }), staleTime: 0 });

/** The agents the comments can be sent to. None where the host has none, or cannot say. */
export const agentsQuery = (client: ReviewClient) =>
  queryOptions({ queryKey: ['agents'], queryFn: () => client.agents().catch(() => []), staleTime: 0 });

/**
 * The lines of inquiry written out for the review (decision 0014), each stop saying whether its
 * lines have changed since. Read from their file each time: an agent's host writes them elsewhere.
 * A copy of a review has those it came with, or none.
 */
export const notesQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({ queryKey: ['notes', changeSetId], queryFn: async () => (await client.call('notes.get', { changeSetId })).inquiries });

/**
 * The follow-ups written under the review's notes, and an agent's replies (decision 0026). Read from
 * their file each time: an agent replies through another process. A copy of a review made before
 * there were follow-ups has none.
 */
export const threadsQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({ queryKey: ['threads', changeSetId], queryFn: async () => (await client.call('threads.get', { changeSetId }).catch(() => ({ threads: [] }))).threads });

/** What a review is focused by when its host cannot say: nothing folded, and the Focus view. */
export const NO_FOCUS: MethodOutput<'focus.get'> = { folds: [], view: { shown: 'focus', by: 'settings' } };

/**
 * What an agent folded away in the review, and the view it opens in (decision 0016). A copy of a
 * review shared before there were folds, or a host that cannot say, has none.
 */
export const focusQuery = (client: ReviewClient, changeSetId: string) =>
  queryOptions({ queryKey: ['focus', changeSetId], queryFn: () => client.call('focus.get', { changeSetId }).catch(() => NO_FOCUS) });

/** A name clicked in the code, as a lookup asks about it: where it was clicked, on which side, at which column. */
type Named = Extract<PaneTarget, { kind: 'symbol' }>;
const asked = (t: Named) => ({ name: t.name, from: { path: t.path, line: t.line, ...(t.side ? { side: t.side } : {}), ...(t.col !== undefined ? { col: t.col } : {}) } });

/** A language server that has not answered a lookup in this long is no longer waited for. */
const PRECISE_GIVE_UP_MS = 6 * 60_000;
/** A precise answer, or where it stands, and when it was first asked for while the server was not ready. */
export type Precise = PreciseAnswer & { began: number };

/**
 * A name looked up by text search, which answers at once. The language server is asked at the same
 * time (preciseQuery); a server that is up answers within a moment, and so the text-search answer is
 * given only once that moment has passed: then only the server's answer is drawn.
 */
export const lookupQuery = (client: ReviewClient, changeSetId: string, target: Named) =>
  queryOptions({
    queryKey: ['lookup', changeSetId, target.path, target.line, target.side ?? 'new', target.col ?? -1, target.name, target.qualifier ?? ''],
    queryFn: async ({ client: cache }) => {
      const precise = cache.fetchQuery(preciseQuery(client, changeSetId, target)).catch(() => undefined);
      const found = await client.call('nav.lookup', { changeSetId, ...asked(target) });
      await Promise.race([precise, new Promise((resolve) => setTimeout(resolve, 180))]);
      return found;
    },
  });

/**
 * The same name, answered by the language server for its file. While the server is starting or
 * reading the project it says so (pending), and is asked again, each time waiting longer for it, for
 * up to six minutes. Asked again after something changed which servers may run (lsp.trust).
 */
export const preciseQuery = (client: ReviewClient, changeSetId: string, target: Named) =>
  queryOptions({
    queryKey: ['precise', changeSetId, target.path, target.line, target.side ?? 'new', target.col ?? -1, target.name, target.qualifier ?? ''],
    queryFn: async ({ client: cache, queryKey }): Promise<Precise> => {
      const before = cache.getQueryData<Precise>(queryKey);
      const waiting = before?.status === 'pending';
      const began = waiting ? before.began : Date.now();
      const answer: PreciseAnswer = await client
        .call('nav.precise', { changeSetId, ...asked(target), wait: waiting ? 20_000 : 1500 })
        .catch((err: unknown): PreciseAnswer => ({ status: 'unavailable', note: `The language server could not be asked: ${err instanceof Error ? err.message : String(err)}` }));
      if (answer.status === 'pending' && Date.now() - began > PRECISE_GIVE_UP_MS) {
        return { status: 'unavailable', note: `${answer.server ?? 'The language server'} is still reading the project. Look the name up again in a while.`, began };
      }
      // A lookup may have started a server, or found it ready: the header says how they stand.
      if (answer.status !== 'pending') void cache.invalidateQueries({ queryKey: serversQuery(client, changeSetId).queryKey });
      return { ...answer, began };
    },
    staleTime: Infinity,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 250 : false),
  });

/** Head-side lines of a file outside the change, about one line, for a side trip to a place there. */
export const textQuery = (client: ReviewClient, changeSetId: string, path: string, line: number, end?: number) =>
  queryOptions({
    queryKey: ['text', changeSetId, path, line, end],
    // A pane of a walk reads all its stops' lines; any other the lines around its place.
    queryFn: () => client.call('text.read', { changeSetId, path, ...(end !== undefined ? walkLines(line, end) : placeLines(line)) }),
  });

/** Which commit last changed each line of a changed file at the merge base, for the history lane. */
export const blameQuery = (client: ReviewClient, changeSetId: string, path: string) =>
  queryOptions({ queryKey: ['blame', changeSetId, path], queryFn: () => client.call('history.blame', { changeSetId, path }) });

/** The commits that shaped lines `start` to `end` of a file at the merge base, newest first: a history pane. */
export const linesHistoryQuery = (client: ReviewClient, changeSetId: string, path: string, start: number, end: number) =>
  queryOptions({ queryKey: ['history', changeSetId, path, start, end], queryFn: () => client.call('history.lines', { changeSetId, path, start, end }) });

/** One commit: its message, author and files. A commit pane. */
export const commitQuery = (client: ReviewClient, changeSetId: string, sha: string) =>
  queryOptions({ queryKey: ['commit', changeSetId, sha], queryFn: () => client.call('history.commit', { changeSetId, sha }) });

/** A pull request's title and description, from GitHub through the host. Says why when it could not be read. */
export const pullRequestQuery = (client: ReviewClient, changeSetId: string, number: number) =>
  queryOptions({ queryKey: ['pullRequest', changeSetId, number], queryFn: () => client.call('history.pullRequest', { changeSetId, number }) });
