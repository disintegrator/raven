// The one table from protocol method to engine call. Every host routes through it, so adding a method
// means one schema in the protocol and one line here, never per-host plumbing.
import type { MethodInput, MethodName, MethodOutput } from '@raven/protocol';
import { drawDiagram } from './diagram.ts';
import type { ReviewEngine } from './engine.ts';

export type Handlers = { [M in MethodName]: (input: MethodInput<M>) => Promise<MethodOutput<M>> };

export function handlers(engine: ReviewEngine): Handlers {
  return {
    'changeset.open': (i) => engine.open(i),
    'segments.list': async ({ changeSetId }) => ({ segments: engine.segments(changeSetId) }),
    'file.get': async ({ changeSetId, path }) => engine.file(changeSetId, path),
    'rules.list': async ({ dir }) => ({ rules: await engine.rules(dir) }),
    'rules.add': ({ dir, scope, pattern, value }) => engine.addRule(dir, scope, pattern, value),
    'rules.remove': ({ dir, scope, line }) => engine.removeRule(dir, scope, line),
    'review.get': ({ changeSetId }) => engine.reviewState(changeSetId),
    'review.mark': ({ changeSetId, keys, viewed }) => engine.mark(changeSetId, keys, viewed),
    'review.override': ({ changeSetId, path, value }) => engine.override(changeSetId, path, value),
    'review.setBase': ({ changeSetId, base }) => engine.setBase(changeSetId, base),
    'canvas.get': ({ changeSetId }) => engine.canvas(changeSetId),
    'canvas.set': async ({ changeSetId, canvas }) => (await engine.setCanvas(changeSetId, canvas), {}),
    'snapshot.make': ({ changeSetId, title, pullRequest }) => engine.snapshot(changeSetId, { ...(title ? { title } : {}), ...(pullRequest ? { pullRequest } : {}) }),
    'notes.get': async ({ changeSetId }) => ({ inquiries: await engine.inquiries(changeSetId) }),
    'notes.put': ({ changeSetId, ...inquiry }) => engine.putInquiry(changeSetId, inquiry),
    'notes.add': ({ changeSetId, inquiry, title, stop }) => engine.addNote(changeSetId, { ...(inquiry ? { inquiry } : {}), ...(title ? { title } : {}), stop }),
    'notes.remove': async ({ changeSetId, id, stop }) => (await engine.removeInquiry(changeSetId, id, stop), {}),
    'threads.get': async ({ changeSetId }) => ({ threads: await engine.threads(changeSetId) }),
    'threads.write': ({ changeSetId, on, id, body }) => engine.writeFollowup(changeSetId, { on, id, body }),
    'threads.remove': async ({ changeSetId, id }) => (await engine.removeFollowup(changeSetId, id), {}),
    'focus.get': ({ changeSetId }) => engine.focus(changeSetId),
    'focus.put': ({ changeSetId, author, folds }) => engine.putFocus(changeSetId, { ...(author ? { author } : {}), folds }),
    'focus.view': ({ changeSetId, shown }) => engine.setFocusView(changeSetId, shown),
    'comment.upsert': ({ changeSetId, id, anchor, body }) => engine.upsertComment(changeSetId, { ...(id ? { id } : {}), anchor, body }),
    'comment.remove': async ({ changeSetId, id }) => (await engine.removeComment(changeSetId, id), {}),
    'text.read': ({ changeSetId, path, start, end }) => engine.read(changeSetId, path, start, end),
    'nav.lookup': ({ changeSetId, name, from }) => engine.lookup(changeSetId, name, from),
    'nav.precise': ({ changeSetId, name, from, wait }) => engine.precise(changeSetId, name, from, wait),
    'lsp.status': ({ changeSetId, start }) => engine.lspStatus(changeSetId, start),
    'lsp.trust': ({ changeSetId, allowed }) => engine.setTrust(changeSetId, allowed),
    'feedback.preview': ({ changeSetId }) => engine.feedback(changeSetId),
    'history.blame': ({ changeSetId, path }) => engine.blame(changeSetId, path),
    'history.lines': ({ changeSetId, path, start, end }) => engine.lineHistory(changeSetId, path, start, end),
    'history.commit': ({ changeSetId, sha }) => engine.commit(changeSetId, sha),
    'history.pullRequest': ({ changeSetId, number }) => engine.pullRequest(changeSetId, number),
    // Any change set the host has open: a diagram is drawn the same for each, but asked for within one, as everything is.
    'diagram.draw': async ({ changeSetId, source }) => (engine.summary(changeSetId), drawDiagram(source)),
  };
}
