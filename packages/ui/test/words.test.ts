// What the header says of the language servers, the base of the review and its answer, worked out
// with no page: the models under the app's header.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BaseOption, Comment, LspServer, LspStatus } from '@raven/protocol';
import { answeredInWords, answerInWords, commentLabel, commentOrder, isTheirs, waitingInWords } from '../src/model/answer.ts';
import { basesInWords } from '../src/model/bases.ts';
import { bytes, listed, lookupsInWords, memoryInWords, ownTools } from '../src/model/servers.ts';

const server = (name: string, state: LspServer['state'], over: Partial<LspServer> = {}): LspServer => ({ name, state, languages: [name], files: 1, ...over });
const status = (servers: LspServer[], over: Partial<LspStatus> = {}): LspStatus => ({
  enabled: true, servers, budget: 0, used: 0, settings: { file: '/x/config.toml', exists: false, problems: [] }, trust: { allowed: false, repository: '/x' }, ...over,
});

test('lookups are precise, loading, or a text search, and the header says why', () => {
  assert.deepEqual(lookupsInWords(undefined), { text: 'text search', tone: 'plain', why: 'Names are looked up by text search.' });
  assert.equal(lookupsInWords(status([server('go', 'ready')])).text, 'precise');
  assert.deepEqual(lookupsInWords(status([server('go', 'loading'), server('ts', 'starting')])), { text: 'loading go, ts', tone: 'warn', why: 'A language server is reading the project. Until it has, names are looked up by text search.' });
  const some = lookupsInWords(status([server('go', 'idle'), server('ts', 'missing')]));
  assert.deepEqual([some.text, some.why], ['precise for go', 'No language server could be used for ts: those lookups are text searches.']);
  const own = lookupsInWords(status([server('go', 'missing', { own: 'gopls' }), server('py', 'failed', { own: 'pyright' })]));
  assert.deepEqual([own.text, own.tone, own.why], ['text search', 'warn', 'This repository has its own gopls and pyright, which is not run until you allow it here.']);
  // Turned off, or with a note, nothing is precise, whatever the servers say.
  assert.equal(lookupsInWords(status([server('go', 'ready')], { note: 'The change has gone.' })).why, 'The change has gone.');
  assert.equal(lookupsInWords(status([server('go', 'ready')], { enabled: false })).text, 'text search');
});

test('memory is told in MiB and GiB, and so is the limit on it', () => {
  assert.deepEqual([bytes(300 * 1024 ** 2), bytes(1.5 * 1024 ** 3), bytes(16 * 1024 ** 3)], ['300 MiB', '1.5 GiB', '16 GiB']);
  assert.equal(memoryInWords(status([])), 'No limit is set on the memory language servers hold.');
  assert.equal(memoryInWords(status([], { budget: 16 * 1024 ** 3 })), 'All language servers together may hold 16 GiB. Past that, the one asked longest ago is stopped.');
  assert.equal(memoryInWords(status([], { used: 1024 ** 3 })), 'All language servers together hold 1.0 GiB. No limit is set.');
  assert.deepEqual([listed([]), listed(['a']), listed(['a', 'b', 'c'])], ['', 'a', 'a, b and c']);
  assert.deepEqual(ownTools(status([server('go', 'missing', { own: 'gopls' }), server('go2', 'missing', { own: 'gopls' }), server('ts', 'ready')])), ['gopls']);
});

const base = (ref: string, kind: BaseOption['kind'], current: boolean, onDefault = true): BaseOption => ({
  ref, kind, current, onDefault, why: { requested: "the pull request's base", parent: 'the branch this one builds on', default: 'the default branch', chosen: 'your choice' }[kind], mergeBase: 'm', total: { files: 1, additions: 1, deletions: 0 },
});

test('the base is spoken of when there is a choice of it, or the one asked for could not be used', () => {
  assert.equal(basesInWords({ baseOptions: [base('origin/main', 'default', true)] }), undefined);
  const stacked = basesInWords({ baseOptions: [base('origin/feature-a', 'parent', false, false), base('origin/main', 'default', true)] })!;
  assert.equal(stacked.text, 'The branch this one builds on is origin/feature-a, which is not in origin/main yet. This review against origin/main includes the work on that branch too.');
  assert.deepEqual(stacked.others.map((o) => o.ref), ['origin/feature-a']);
  assert.equal(
    basesInWords({ baseOptions: [base('origin/feature-a', 'requested', true, false), base('origin/main', 'default', false)] })!.text,
    "This review is against origin/feature-a, the pull request's base, which is not in origin/main yet. It shows only the work on this branch.",
  );
  assert.deepEqual(basesInWords({ baseOptions: [base('origin/main', 'default', true)], baseNote: 'Could not use x.' }), { note: 'Could not use x.', text: '', others: [] });
});

const WHO = 'The command that opened this review';

test('the bar says who waits for the answer, or that an answer waits for them', () => {
  assert.equal(waitingInWords(undefined, 1), undefined);
  assert.equal(waitingInWords({ waiting: false, who: WHO }, 1), undefined);
  assert.deepEqual(waitingInWords({ waiting: true, who: WHO }, 0), { ready: false, text: `${WHO} is waiting for your answer: comments, or approval with none.` });
  assert.equal(waitingInWords({ waiting: true, who: WHO }, 2)!.text, `${WHO} is waiting for your answer. You have 2 comments to send.`);
  assert.deepEqual(waitingInWords({ waiting: false, who: WHO, ready: 'approval' }, 0), { ready: true, text: 'Your approval goes to the next command that asks for this review.' });
  assert.equal(waitingInWords({ waiting: false, who: WHO, ready: 'comments' }, 1)!.text, 'Your comment goes to the next command that asks for this review.');
});

test('giving the answer says what it does, and what became of it', () => {
  assert.deepEqual(answerInWords({ waiting: true, who: WHO, closes: true }, 1), {
    explain: 'Sending gives this comment to the command that opened this review and ends this review. Run the review again to see what was done about it.',
    label: 'Send 1 comment',
  });
  assert.deepEqual(answerInWords({ waiting: false, who: 'A command' }, 0), {
    explain: 'No command is asking for this review right now. Approval is kept as your answer for the next one that does.',
    label: 'Approve with no comments when asked',
  });
  assert.deepEqual(answeredInWords({ waiting: true, who: WHO }, 2, { delivered: true, closed: true }), {
    ended: { title: 'Sent 2 comments', text: `${WHO} has them, and this review is closed. Your marks are kept for the next one.` },
  });
  assert.deepEqual(answeredInWords({ waiting: true, who: 'A command' }, 1, { delivered: true, closed: false }), { said: 'Sent 1 comment to a command.' });
  assert.deepEqual(answeredInWords({ waiting: false, who: 'A command' }, 0, { delivered: false, closed: false }), { said: 'Your approval goes to the next command that asks for this review.' });
});

test('beside a conversation the answer goes there at once, and nobody is said to wait', () => {
  const beside = { waiting: false, who: 'This conversation', direct: true };
  assert.equal(waitingInWords(beside, 1), undefined);
  assert.deepEqual(answerInWords(beside, 2), { explain: 'These 2 comments go to this conversation, once you have seen what is sent. The review stays open.', label: 'Send 2 comments' });
  assert.deepEqual(answerInWords(beside, 0), { explain: 'With no comments to send, your answer is approval. It goes to this conversation, once you have seen what is sent.', label: 'Approve with no comments' });
  assert.deepEqual(answeredInWords(beside, 0, { delivered: true, closed: false }), { said: 'Approval given to this conversation.' });
});

test('comments not sent come first, and whose a comment is depends on whether this is a copy', () => {
  const c = (id: string, path: string, line: number, sent: boolean, over: Partial<Comment> = {}): Comment => ({ id, anchor: { path, side: 'new', line }, body: id, quote: '', at: '', sent, ...over });
  const list = [c('a', 'b.go', 1, true), c('b', 'b.go', 9, false), c('c', 'a.go', 3, false)];
  assert.deepEqual(commentOrder(list).map((x) => x.id), ['c', 'b', 'a']);
  const fromCopy = c('r', 'a.go', 1, false, { author: 'Rae', origin: 's1' });
  assert.deepEqual([isTheirs(fromCopy, true, 'Ada'), isTheirs(fromCopy, true, 'Rae'), isTheirs(c('x', 'a.go', 1, true), false, undefined)], [true, false, true]);

  // What a comment says above itself under its line: in a review, and in a copy of one.
  assert.deepEqual([c('m', 'a.go', 1, false), c('s', 'a.go', 1, true), fromCopy, { ...fromCopy, sent: true }].map((x) => commentLabel(x, true, 'Ada')), [
    'Your comment, not sent yet', 'Sent to the agent', 'Rae, from a shared copy, not sent yet', 'Rae, sent to the agent',
  ]);
  assert.deepEqual([c('m', 'a.go', 1, false), c('s', 'a.go', 1, true, { author: 'Ada' }), c('n', 'a.go', 1, true)].map((x) => commentLabel(x, false, undefined)), [
    'Your comment, kept in this browser', 'Ada', "The review's author",
  ]);
});
