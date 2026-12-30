// The host of a shared review: it answers the page from a snapshot, with no engine behind it. What
// the review showed when it was shared is there to read; anything else was not part of it, and says
// so. The reader can add comments of their own, mark what they have read and walk the canvas their
// own way: those are theirs, kept in their browser, and never change the snapshot. A copy saved from
// the page carries their comments along, to send back.
//
// This runs in a page, and inside every shared file. It takes what it runs with from the parts of the
// protocol that carry no schema; from the protocol as a whole it takes types only.
import type { Canvas, Comment, FileView, MethodInput, MethodName, MethodOutput, ReviewState, Snapshot } from '@raven/protocol';
import { captureKey } from '@raven/protocol/capture';
import { feedbackMarkdown } from '@raven/protocol/feedback';
import { snapshotFileName } from '@raven/protocol/page';
import type { ReviewClient } from '../client.ts';

/** Where a reader's own doings are kept between visits: a browser's storage, or nowhere. */
export interface Keep {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** What a reader of a shared review has done with it. */
interface Mine {
  /** The name their comments are signed with. */
  name?: string;
  comments: Comment[];
  viewed: Record<string, boolean>;
  canvas?: Canvas;
}

export interface SnapshotTools {
  /** The file for a snapshot, drawn the way this page is. */
  html(snapshot: Snapshot): string;
  /** A new id for a comment. */
  id?(): string;
}

const NOT_SHARED: Partial<Record<MethodName, string>> = {
  'nav.lookup': 'This name was not looked up in the review that was shared, so there is nothing to show for it here.',
  'text.read': 'These lines were not part of the review that was shared.',
  'file.get': 'This file was not part of the review that was shared.',
  'history.lines': 'This history was not opened in the review that was shared.',
  'history.commit': 'This commit was not opened in the review that was shared.',
  'diagram.draw': 'This diagram was not drawn when the review was shared.',
};
const FIXED = 'A shared review is a copy of what its author saw: this cannot be changed in it.';

export function snapshotClient(snapshot: Snapshot, keep: Keep, tools: SnapshotTools): ReviewClient {
  const slot = `raven.share.${snapshot.id}`;
  let mine: Mine = { comments: [], viewed: {} };
  try {
    const kept = JSON.parse(keep.get(slot) ?? 'null') as Partial<Mine> | null;
    if (kept) mine = { comments: kept.comments ?? [], viewed: kept.viewed ?? {}, ...(kept.name ? { name: kept.name } : {}), ...(kept.canvas ? { canvas: kept.canvas } : {}) };
  } catch {
    // What was kept cannot be read: the reader starts afresh.
  }
  const save = () => {
    try {
      keep.set(slot, JSON.stringify(mine));
    } catch {
      // Nowhere to keep it (storage is full or closed to this page): it lasts as long as the page.
    }
  };
  const captured = <T>(method: MethodName, input: unknown): T | undefined => snapshot.captures[captureKey(method, input)] as T | undefined;
  const newId = tools.id ?? (() => `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

  /** The author's comments as the snapshot has them, then the reader's own. A copy opened by its own writer shows each once. */
  const comments = (): Comment[] => {
    const own = new Set(mine.comments.map((c) => c.id));
    return [
      // The author's comments are not the reader's to send or remove.
      ...snapshot.review.comments.filter((c) => !own.has(c.id)).map((c) => ({ ...c, sent: true })),
      ...mine.comments,
    ];
  };
  const state = (): ReviewState => ({
    viewed: Object.fromEntries(Object.entries(snapshot.review.viewed).map(([key, was]) => [key, key in mine.viewed ? (mine.viewed[key] ? 'viewed' : 'unviewed') : was])),
    comments: comments(),
    overrides: snapshot.review.overrides,
    ...(mine.name ? { me: mine.name } : {}),
  });

  const call = async (method: MethodName, input: Record<string, unknown>): Promise<unknown> => {
    switch (method) {
      case 'review.get': return state();
      case 'review.mark': {
        for (const key of (input.keys as string[]) ?? []) mine.viewed[key] = input.viewed === true;
        save();
        return state();
      }
      case 'canvas.get': return mine.canvas ?? snapshot.canvas;
      case 'canvas.set':
        mine.canvas = input.canvas as Canvas;
        save();
        return {};
      case 'comment.upsert': {
        const anchor = input.anchor as Comment['anchor'];
        const before = mine.comments.find((c) => c.id === input.id);
        if (input.id && !before) throw new Error('That comment is its author\'s: it cannot be changed in a copy.');
        // The code it is about, from the file as the snapshot has it.
        const view = captured<FileView>('file.get', { path: anchor.path });
        const lines = ((anchor.side === 'new' ? view?.newText : view?.oldText) ?? '').split('\n');
        const key = anchor.key ?? view?.segments.find((s) => { const r = anchor.side === 'new' ? s.head : s.base; return !!r && anchor.line >= r[0] && anchor.line <= r[1]; })?.key;
        const comment: Comment = {
          id: before?.id ?? newId(), anchor: { ...anchor, ...(key ? { key } : {}) }, body: String(input.body),
          quote: lines.slice(anchor.line - 1, anchor.endLine ?? anchor.line).join('\n'),
          at: new Date().toISOString(), sent: false, author: mine.name ?? 'A reader',
        };
        mine.comments = before ? mine.comments.map((c) => (c.id === comment.id ? comment : c)) : [...mine.comments, comment];
        save();
        return comment;
      }
      case 'comment.remove':
        mine.comments = mine.comments.filter((c) => c.id !== input.id);
        save();
        return {};
      case 'feedback.preview':
        return { markdown: feedbackMarkdown(snapshot.change, mine.comments, mine.name), comments: mine.comments };
      case 'nav.precise':
        return captured('nav.precise', input) ?? { status: 'unavailable', note: 'A shared review holds the answers its author looked up, and no language server.' };
      case 'lsp.status':
        return { enabled: false, servers: [], budget: 0, used: 0, settings: { file: '', exists: false, problems: [] }, trust: { allowed: false, repository: snapshot.change.repoRoot } };
      case 'notes.get':
        return captured(method, input) ?? { inquiries: [] };
      // The follow-ups and replies it was shared with, to read; a copy made before there were any has none.
      case 'threads.get':
        return captured(method, input) ?? { threads: [] };
      case 'history.pullRequest':
        return captured(method, input) ?? { unavailable: 'it was not read in the review that was shared' };
      case 'history.blame':
        return captured(method, input) ?? { at: snapshot.change.mergeBase, runs: [], commits: {} };
      case 'segments.list': case 'rules.list': case 'file.get': case 'text.read': case 'nav.lookup': case 'history.lines': case 'history.commit': case 'diagram.draw': {
        const answer = captured(method, input);
        if (answer === undefined) throw new Error(NOT_SHARED[method] ?? 'This was not part of the review that was shared.');
        return answer;
      }
      default:
        throw new Error(FIXED);
    }
  };

  return {
    dir: snapshot.change.repoRoot,
    call: <M extends MethodName>(method: M, input: MethodInput<M>) => call(method, input as Record<string, unknown>) as Promise<MethodOutput<M>>,
    openChange: async () => ({ ...snapshot.change, title: snapshot.title, ...(snapshot.pullRequest ? { pullRequest: snapshot.pullRequest } : {}) }),
    agents: async () => [],
    send: async () => {
      throw new Error('A shared review has nobody to send to. Save a copy with your comments, or copy them as Markdown.');
    },
    shared: {
      ...(snapshot.made.by ? { by: snapshot.made.by } : {}),
      at: snapshot.made.at,
      name: () => mine.name,
      setName: (name) => {
        const next = name.trim();
        if (next) mine.name = next;
        else delete mine.name;
        // Comments written before the name was given are signed with it too.
        mine.comments = mine.comments.map((c) => ({ ...c, author: mine.name ?? 'A reader' }));
        save();
      },
    },
    // A copy of the file, with the reader's comments among the author's: what they send back.
    share: async () => {
      const copy: Snapshot = { ...snapshot, review: { ...snapshot.review, comments: [...snapshot.review.comments.filter((c) => !mine.comments.some((m) => m.id === c.id)), ...mine.comments] } };
      return { name: snapshotFileName(snapshot), html: tools.html(copy) };
    },
  };
}
