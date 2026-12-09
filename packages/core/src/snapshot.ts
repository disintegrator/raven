// A review as one document to hand to somebody (raven.snapshot): the change, what the reviewer did,
// where they went, and what the review showed. It is made by asking the engine, at that moment, for
// everything the page would ask for to draw the review as it stands: both sides of every shown file,
// and what each pane on the canvas shows. Nothing is recorded while the reviewer works.
//
// A snapshot holds the source code the review shows. It is made on this machine and goes nowhere
// until its owner sends it.
import { randomBytes } from 'node:crypto';
import { basename } from 'node:path';
import { captureKey, placeLines, walkLines, walkPanes, SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type CanvasPane, type PreciseAnswer, type Snapshot } from '@raven/protocol';
import { diagramsIn, drawDiagram } from './diagram.ts';
import type { ReviewEngine } from './engine.ts';

/** How long a language server is given to finish an answer it is still working on, for each pane. */
const PRECISE_WAIT_MS = 30_000;

export async function makeSnapshot(engine: ReviewEngine, changeSetId: string, about: { title?: string; pullRequest?: number } = {}): Promise<Snapshot> {
  const summary = engine.summary(changeSetId);
  const [state, canvas, by] = await Promise.all([engine.reviewState(changeSetId), engine.canvas(changeSetId), engine.reviewer(changeSetId)]);
  const captures: Record<string, unknown> = {};
  const put = (method: string, input: unknown, answer: unknown) => void (captures[captureKey(method, input)] = answer);
  const inChange = new Map(summary.files.map((f) => [f.path, f]));
  const file = (path: string) => {
    if (captureKey('file.get', { path }) in captures) return;
    put('file.get', { path }, engine.file(changeSetId, path));
  };

  put('segments.list', {}, { segments: engine.segments(changeSetId) });
  put('rules.list', {}, { rules: await engine.rules(summary.repoRoot).catch(() => []) });
  // Every shown file, both sides, and for its old lines which commit last changed each.
  for (const f of summary.files) {
    if (f.disposition !== 'shown') continue;
    file(f.path);
    if (f.oldBlob && !f.binary) put('history.blame', { path: f.path }, await engine.blame(changeSetId, f.path).catch(() => ({ at: summary.mergeBase, runs: [], commits: {} })));
  }

  // What each pane on the canvas shows, asked for the way the page asks.
  const pane = async (p: CanvasPane): Promise<void> => {
    const t = p.target;
    if (t.kind === 'symbol') {
      const from = { path: t.path, line: t.line, ...(t.side ? { side: t.side } : {}), ...(t.col !== undefined ? { col: t.col } : {}) };
      put('nav.lookup', { name: t.name, from }, await engine.lookup(changeSetId, t.name, from));
      let precise: PreciseAnswer = await engine.precise(changeSetId, t.name, from, 10_000);
      for (const end = Date.now() + PRECISE_WAIT_MS; precise.status === 'pending' && Date.now() < end; ) precise = await engine.precise(changeSetId, t.name, from, 10_000);
      // Why no server answered is about this machine (its settings, its folders, what is installed): the reader is told only that none did.
      if (precise.status !== 'ready') {
        precise = { status: 'unavailable', note: precise.status === 'pending'
          ? 'The language server was still reading the project when this review was shared, so this is the text-search answer.'
          : 'No language server answered this when the review was shared, so this is the text-search answer.' };
      }
      put('nav.precise', { name: t.name, from }, precise);
    } else if (t.kind === 'place') {
      // A file of the change is drawn from both its sides, shown or not; any other from the lines around the place.
      const f = inChange.get(t.path);
      if (f && (f.newBlob || f.oldBlob)) file(t.path);
      else {
        const lines = t.end !== undefined ? walkLines(t.line, t.end) : placeLines(t.line);
        put('text.read', { path: t.path, ...lines }, await engine.read(changeSetId, t.path, lines.start, lines.end));
      }
    } else if (t.kind === 'history') {
      put('history.lines', { path: t.path, start: t.start, end: t.end }, await engine.lineHistory(changeSetId, t.path, t.start, t.end));
    } else if (t.kind === 'commit') {
      const commit = await engine.commit(changeSetId, t.sha);
      put('history.commit', { sha: t.sha }, commit);
      if (commit.pr) {
        const pr = await engine.pullRequest(changeSetId, commit.pr).catch(() => ({ unavailable: 'it could not be read when this review was shared' }));
        put('history.pullRequest', { number: commit.pr }, pr);
        if ('pr' in pr && pr.pr) markdown.push(pr.pr.body);
      }
    }
    // A line of inquiry's panel shows what the notes hold, and they are carried below.
  };
  // The lines of inquiry written out for the review, and the place of each stop, so that a reader can walk them.
  const inquiries = await engine.inquiries(changeSetId);
  put('notes.get', {}, { inquiries });
  // The follow-ups under the notes, and an agent's replies, for a reader to read: nobody asks more in a copy.
  const threads = await engine.threads(changeSetId);
  put('threads.get', {}, { threads });
  /** The Markdown the copy shows: summaries, replies, and the descriptions of pull requests on the canvas. */
  const markdown: string[] = [
    ...inquiries.flatMap((q) => (q.summary ? [q.summary] : [])),
    ...threads.flatMap((t) => t.followups.flatMap((f) => (f.reply ? [f.reply.body] : []))),
  ];
  // What an agent folded away, and the view the review opens in: a reader sees what was focused.
  put('focus.get', {}, await engine.focus(changeSetId));
  // Each pane a walk opens, read as the page reads it (decision 0020).
  const walkPane = async (path: string, line: number, end: number | undefined): Promise<void> => {
    const f = inChange.get(path);
    if (f && (f.newBlob || f.oldBlob)) return file(path);
    const lines = end !== undefined ? walkLines(line, end) : placeLines(line);
    put('text.read', { path, ...lines }, await engine.read(changeSetId, path, lines.start, lines.end));
  };
  await Promise.all(inquiries.flatMap((q) => walkPanes(q.stops)).map((p) => walkPane(p.path, p.line, p.end).catch(() => {})));

  // A pane that cannot be read now (its file has gone since) is left out: the page says it is not part of the share.
  await Promise.all(canvas.panes.map((p) => pane(p).catch(() => {})));

  // Every diagram in the Markdown the copy shows, drawn: a reader has no engine to draw them (decision 0019).
  for (const source of new Set(markdown.flatMap(diagramsIn))) put('diagram.draw', { source }, drawDiagram(source));

  return {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    id: randomBytes(9).toString('base64url'),
    made: { at: new Date().toISOString(), ...(by ? { by } : {}), tool: 'raven' },
    title: about.title ?? `${summary.worktree ? 'Working tree' : summary.head} against ${summary.baseRef}`,
    ...(about.pullRequest ? { pullRequest: about.pullRequest } : {}),
    // The folder the repository is in on this machine is nobody else's business: its name is kept.
    change: { ...summary, repoRoot: basename(summary.repoRoot) },
    // Every comment says who wrote it: the reviewer's own are signed here, as they leave.
    review: { viewed: state.viewed, comments: state.comments.map((c) => (c.author || !by ? c : { ...c, author: by })), overrides: state.overrides },
    canvas,
    captures,
  };
}
