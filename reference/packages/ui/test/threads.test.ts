// Follow-ups and an agent's replies (decision 0026) as the page shows them, worked out with no page:
// the thread under a note, whether another follow-up can be written there, what each one's state
// says, what the bar under the header says, which replies are new, and the threads whose note has gone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Followup, Thread } from '@raven/protocol';
import { askedInWords, askInWords, canFollowUp, followupInWords, freshReplies, freshReplyInWords, goneInWords, goneThreadsIn, inState, isOpen, threadOn } from '../src/model/threads.ts';

const at = '2026-12-09T10:00:00Z';
const followup = (id: string, state: Followup['state'], over: Partial<Followup> = {}): Followup => ({ id, body: `Asked in ${id}`, at, state, ...over });
const replied = (id: string) => followup(id, 'answered', { reply: { body: `Replied to ${id}`, at, author: 'An agent' } });
const thread = (id: string, on: Thread['on'], followups: Followup[], over: Partial<Thread> = {}): Thread => ({
  id, on, at, followups,
  about: on.stop ? { title: 'How Two counts', path: 'a.go', line: 5, note: '`Two` adds `One` to itself.', author: 'An agent' } : { title: 'How Two counts', summary: 'Twice.', author: 'An agent' },
  ...over,
});

const onNote = thread('t1', { inquiry: 'q1', stop: 's2' }, [replied('f1'), followup('f2', 'draft')]);
const onPanel = thread('t2', { inquiry: 'q1' }, [followup('f3', 'taken', { takenBy: 'An agent' })]);
const gone = thread('t3', { inquiry: 'q1', stop: 's9' }, [replied('f4')], { gone: true, about: { title: 'How Two counts', path: 'a.go', line: 7, endLine: 9, note: 'Was here.', author: 'An agent' } });
const elsewhere = thread('t4', { inquiry: 'q2', stop: 's1' }, [followup('f5', 'asked')], { gone: true });

test('the thread under a note, or a panel, is found by where it is; one whose note has gone is not', () => {
  assert.equal(threadOn([onNote, onPanel, gone], { inquiry: 'q1', stop: 's2' }), onNote);
  assert.equal(threadOn([onNote, onPanel, gone], { inquiry: 'q1' }), onPanel, 'the panel is the inquiry with no stop');
  assert.equal(threadOn([onNote, onPanel, gone], { inquiry: 'q1', stop: 's9' }), undefined);
  // Those whose note has gone stay with their line of inquiry; a panel's own is never among them.
  assert.deepEqual(goneThreadsIn([onNote, onPanel, gone, elsewhere, { ...onPanel, gone: true }], 'q1'), [gone]);
  assert.equal(goneInWords(gone), 'A note on a.go:7-9 by An agent, since taken out or written anew. It read:');
  assert.equal(goneInWords({ ...gone, about: { title: 'T', path: 'go.mod' } }), 'A note on go.mod, since taken out or written anew. It read:');
});

test('one follow-up at a time under a note, and the reviewer\'s to change until an agent has it', () => {
  assert.deepEqual([canFollowUp(undefined), canFollowUp(thread('t', { inquiry: 'q' }, [])), canFollowUp(onNote), canFollowUp(onPanel), canFollowUp(gone)], [true, true, false, false, true]);
  assert.deepEqual((['draft', 'asked', 'taken', 'answered'] as const).map((s) => isOpen(followup('f', s))), [true, true, false, false]);
  assert.deepEqual(inState([onNote, onPanel, gone, elsewhere], 'answered').map((f) => f.id), ['f1', 'f4']);
  assert.deepEqual((['draft', 'asked', 'taken', 'answered'] as const).map((s) => followupInWords(followup('f', s))), [
    'Not asked yet: Ask, under the header, asks it with any others.',
    'Asked. It goes to an agent when one next asks for this review.',
    'An agent has it.',
    'Replied.',
  ]);
  assert.equal(followupInWords(followup('f', 'taken', { takenBy: 'Another agent' })), 'Another agent has it.');
});

test('the bar under the header says what asking does, and what became of it', () => {
  const waiting = { waiting: true, who: 'An agent', followups: true };
  const idle = { waiting: false, who: 'A command', followups: true };
  assert.deepEqual(askInWords(1, 0, waiting), { text: 'You have 1 follow-up to ask. An agent is waiting, and has it at once.', label: 'Ask 1 follow-up' });
  assert.deepEqual(askInWords(3, 1, idle), { text: 'You have 3 follow-ups to ask. No agent is waiting for this review now: they go to the next that asks.', label: 'Ask 3 follow-ups' });
  assert.deepEqual([askInWords(0, 1, idle), askInWords(0, 2, idle)], [{ text: 'A follow-up you asked waits for an agent to ask for this review.' }, { text: '2 follow-ups you asked wait for an agent to ask for this review.' }]);
  assert.equal(askInWords(0, 0, waiting), undefined);
  // Beside a conversation they go there at once, those asked elsewhere that no agent took with them.
  const beside = { waiting: false, who: 'This conversation', direct: true, followups: true };
  assert.deepEqual(askInWords(1, 1, beside), { text: 'You have 2 follow-ups to ask. They go to this conversation, once you have seen what is sent.', label: 'Ask 2 follow-ups' });
  assert.equal(askInWords(0, 0, beside), undefined);
  assert.equal(askedInWords(1, true, beside), 'Asked 1 follow-up: this conversation has it.');
  assert.deepEqual([askedInWords(1, true, waiting), askedInWords(2, false, idle), askedInWords(0, false, idle)], [
    'Asked 1 follow-up: an agent has it.',
    'Asked 2 follow-ups. They go to an agent when one next asks for this review.',
    'There was nothing to ask.',
  ]);
});

test('a reply that was not there before is news, said with where it is', () => {
  const before = [onNote, onPanel];
  const after = [{ ...onNote }, { ...onPanel, followups: [replied('f3')] }];
  const fresh = freshReplies(before, after);
  assert.deepEqual(fresh.map((r) => [r.thread.id, r.followup.id]), [['t2', 'f3']]);
  assert.equal(freshReplyInWords(fresh[0]!), 'An agent replied to your follow-up on "How Two counts".');
  assert.equal(freshReplyInWords({ thread: onNote, followup: replied('f1') }), 'An agent replied to your follow-up on a note of "How Two counts".');
  assert.deepEqual(freshReplies(after, after), [], 'a reply seen before is not news again');
});
