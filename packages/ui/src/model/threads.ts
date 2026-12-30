// Follow-ups and an agent's replies (decision 0026), as plain data and words: the thread under a
// note, whether another follow-up can be written there, what a follow-up's state says, what Ask does,
// which replies are new, and the threads whose note has gone, which stay where the note was.
import type { Followup, Thread, ThreadOn } from '@raven/protocol';
import type { AnswerState } from '../client.ts';

/** Do two places name the same note, or the same line of inquiry's panel? */
export const sameOn = (a: ThreadOn, b: ThreadOn) => a.inquiry === b.inquiry && a.stop === b.stop;

/** The thread under a note, or under a line of inquiry's summary, while that is there. */
export const threadOn = (threads: readonly Thread[], on: ThreadOn) => threads.find((t) => !t.gone && sameOn(t.on, on));

/** Can a follow-up be written under this: none there waits for its reply. */
export const canFollowUp = (t: Thread | undefined) => !t || !t.followups.length || t.followups.at(-1)!.state === 'answered';

/** Is this follow-up still the reviewer's to change: no agent has it. */
export const isOpen = (f: Followup) => f.state === 'draft' || f.state === 'asked';

/** The follow-ups in these threads in one state. */
export const inState = (threads: readonly Thread[], state: Followup['state']) => threads.flatMap((t) => t.followups.filter((f) => f.state === state));

const followups = (n: number) => `${n} follow-up${n === 1 ? '' : 's'}`;
/** `who` starts a sentence; inside one it does not. */
const inSentence = (who: string) => who.charAt(0).toLowerCase() + who.slice(1);

/** What is said under a follow-up of how it stands. */
export function followupInWords(f: Followup): string {
  switch (f.state) {
    case 'draft':
      return 'Not asked yet: Ask, under the header, asks it with any others.';
    case 'asked':
      return 'Asked. It goes to an agent when one next asks for this review.';
    case 'taken':
      return `${f.takenBy ?? 'An agent'} has it.`;
    case 'answered':
      return 'Replied.';
  }
}

/**
 * What the bar under the header says of follow-ups: those written and not asked, with what asking
 * them does, or those asked that no agent has yet. Undefined when there are neither.
 */
export function askInWords(drafts: number, asked: number, a: AnswerState | undefined): { text: string; label?: string } | undefined {
  if (a?.direct) {
    // Asked elsewhere and not taken by an agent there: they can be asked here with the others.
    const n = drafts + asked;
    return n ? { text: `You have ${followups(n)} to ask. ${n === 1 ? 'It goes' : 'They go'} to ${inSentence(a.who)}, once you have seen what is sent.`, label: `Ask ${followups(n)}` } : undefined;
  }
  if (drafts) {
    const then = a?.waiting ? `${a.who} is waiting, and has ${drafts === 1 ? 'it' : 'them'} at once.` : `No agent is waiting for this review now: ${drafts === 1 ? 'it goes' : 'they go'} to the next that asks.`;
    return { text: `You have ${followups(drafts)} to ask. ${then}`, label: `Ask ${followups(drafts)}` };
  }
  if (asked) return { text: `${asked === 1 ? 'A follow-up you asked waits' : `${followups(asked)} you asked wait`} for an agent to ask for this review.` };
  return undefined;
}

/** What became of follow-ups asked: an agent has them, or they wait for one. */
export function askedInWords(asked: number, delivered: boolean, a: AnswerState | undefined): string {
  if (!asked) return 'There was nothing to ask.';
  return delivered ? `Asked ${followups(asked)}: ${inSentence(a?.who ?? 'An agent')} has ${asked === 1 ? 'it' : 'them'}.` : `Asked ${followups(asked)}. ${asked === 1 ? 'It goes' : 'They go'} to an agent when one next asks for this review.`;
}

/** The follow-ups replied to in `now` that had no reply in `before`, each with its thread. */
export function freshReplies(before: readonly Thread[], now: readonly Thread[]): Array<{ thread: Thread; followup: Followup }> {
  const replied = new Set(inState(before, 'answered').map((f) => f.id));
  return now.flatMap((thread) => thread.followups.filter((f) => f.state === 'answered' && !replied.has(f.id)).map((followup) => ({ thread, followup })));
}

/** What the page says when an agent's reply arrives while it is open. */
export const freshReplyInWords = ({ thread, followup }: { thread: Thread; followup: Followup }) =>
  `${followup.reply?.author ?? 'An agent'} replied to your follow-up on ${thread.about.path === undefined ? `"${thread.about.title}"` : `a note of "${thread.about.title}"`}.`;

/**
 * The threads of a line of inquiry whose note has gone (taken out, or written anew elsewhere): they
 * stay with the line of inquiry, in the order they were begun.
 */
export const goneThreadsIn = (threads: readonly Thread[], inquiry: string) => threads.filter((t) => t.gone && t.on.inquiry === inquiry && t.on.stop !== undefined);

/** What a thread whose note has gone says of it, before the note as it read. */
export const goneInWords = (t: Thread) => {
  const a = t.about;
  const where = a.path === undefined ? '' : ` on ${a.path}${a.line === undefined ? '' : `:${a.line}${a.endLine && a.endLine !== a.line ? `-${a.endLine}` : ''}`}`;
  return `A note${where}${a.author ? ` by ${a.author}` : ''}, since taken out or written anew. It read:`;
};
