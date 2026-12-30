// The review's answer, in words: what the page says while a command waits for it, what giving it
// does, and what became of it. And the comments it is made of: in what order, and whose each is.
import type { Comment } from '@raven/protocol';
import type { Answered, AnswerState } from '../client.ts';

const comments = (n: number) => `${n} comment${n === 1 ? '' : 's'}`;
/** `who` starts a sentence; inside one it does not. */
const inSentence = (who: string) => who.charAt(0).toLowerCase() + who.slice(1);

/** What the bar under the header says: an answer waits for the next command, or a command waits for an answer. */
export function waitingInWords(a: AnswerState | undefined, unsent: number): { ready: boolean; text: string } | undefined {
  if (!a) return undefined;
  if (a.ready) {
    return { ready: true, text: a.ready === 'approval' ? 'Your approval goes to the next command that asks for this review.' : `Your ${unsent === 1 ? 'comment goes' : 'comments go'} to the next command that asks for this review.` };
  }
  if (!a.waiting) return undefined;
  return { ready: false, text: `${a.who} is waiting for your answer${unsent ? `. You have ${comments(unsent)} to send.` : ': comments, or approval with none.'}` };
}

/** What giving the answer does, and the button that gives it: n comments, or approval when there are none. */
export function answerInWords(a: AnswerState | undefined, n: number): { explain: string; label: string } {
  const them = inSentence(a?.who ?? 'A command');
  if (a?.direct) {
    return n
      ? { explain: `${n === 1 ? 'This comment goes' : `These ${n} comments go`} to ${them}, once you have seen what is sent. The review stays open.`, label: `Send ${comments(n)}` }
      : { explain: `With no comments to send, your answer is approval. It goes to ${them}, once you have seen what is sent.`, label: 'Approve with no comments' };
  }
  const waiting = !!a?.waiting;
  const explain = waiting
    ? n
      ? `Sending gives ${n === 1 ? 'this comment' : `these ${n} comments`} to ${them}${a?.closes ? ' and ends this review' : ''}. Run the review again to see what was done about ${n === 1 ? 'it' : 'them'}.`
      : `With no comments to send, your answer is approval. It goes to ${them}${a?.closes ? ' and ends this review' : ''}.`
    : `No command is asking for this review right now. ${n ? `Your ${n === 1 ? 'comment is' : 'comments are'}` : 'Approval is'} kept as your answer for the next one that does.`;
  const label = n ? `Send ${comments(n)}${waiting ? '' : ' when asked'}` : `Approve with no comments${waiting ? '' : ' when asked'}`;
  return { explain, label };
}

/** What became of an answer: the review ended with it, or it was handed over or kept, which is said in a line. */
export function answeredInWords(a: AnswerState | undefined, n: number, result: Answered): { ended: { title: string; text: string } } | { said: string } {
  const who = a?.who ?? 'A command';
  const what = n ? comments(n) : 'approval';
  if (result.closed) {
    return {
      ended: n
        ? { title: `Sent ${what}`, text: `${who} has ${n === 1 ? 'it' : 'them'}, and this review is closed. Your marks are kept for the next one.` }
        : { title: 'Approved with no comments', text: `${who} has been told, and this review is closed.` },
    };
  }
  return { said: result.delivered ? `${n ? `Sent ${what} to` : 'Approval given to'} ${inSentence(who)}.` : `Your ${what} ${n > 1 ? 'go' : 'goes'} to the next command that asks for this review.` };
}

/** Not sent first, then by file and line. */
export const commentOrder = (list: Comment[]) => [...list].sort((a, b) => Number(a.sent) - Number(b.sent) || a.anchor.path.localeCompare(b.anchor.path) || a.anchor.line - b.anchor.line);

/**
 * Is this somebody else's comment? In a review, one that came with a shared copy under another
 * name. In a copy (not live), every comment the copy came with: the reader's own are the ones not sent.
 */
export const isTheirs = (c: Comment, live: boolean, me: string | undefined) => (live ? !!c.author && !!c.origin && c.author !== me : c.sent);

/** Who wrote a comment that is somebody else's. */
export const writerOf = (c: Comment) => c.author ?? "The review's author";

/** Where a comment is: its file and line. */
export const commentPlace = (c: Comment) => `${c.anchor.path}:${c.anchor.line}`;

/** The name of the button that takes a comment away: where it is, and the first of what it says, so that no two are alike. */
export const removeCommentLabel = (c: Comment) => `Remove the comment on ${commentPlace(c)}: ${c.body.length > 40 ? `${c.body.slice(0, 40)}…` : c.body}`;

/** Whose a comment is and how it stands, in a few words: what it says above itself under its line. */
export function commentLabel(c: Comment, live: boolean, me: string | undefined): string {
  if (isTheirs(c, live, me)) return `${writerOf(c)}${live ? (c.sent ? ', sent to the agent' : ', from a shared copy, not sent yet') : ''}`;
  if (!live) return 'Your comment, kept in this browser';
  return c.sent ? 'Sent to the agent' : 'Your comment, not sent yet';
}
