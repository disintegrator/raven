// The reviewer's answer on its way to a conversation (raven host): first staged, as the text that would
// be sent, which changes nothing in the review; then, once whoever hosts the review says the
// conversation has it, marked as sent. Whatever happens in between (the reviewer thinks better of it,
// the program ends, sending fails) leaves the comments and follow-ups as they were, to be sent again.
//
// A proposal is known by its ticket. The same answer staged again before it was marked has the same
// ticket, so a host that sends by ticket never sends it twice. For comments and follow-ups the ticket is
// made of what the review keeps of them, so that holds also when this program ended in between and
// another stages the answer. An approval leaves nothing in the review to go by: its ticket is this
// program's own, and approving again, once one was sent, is another answer.
import { createHash, randomBytes } from 'node:crypto';
import type { ReviewEngine } from '@raven/core';
import { APPROVED, followupsOf, followupsText, REPLY_TO_FOLLOWUPS } from './agent.ts';

export type Decision = 'commented' | 'approved' | 'asked';

export interface Proposal {
  decision: Decision;
  changeSetId: string;
  /** For 'asked': these follow-ups, which may be ones an agent has had already. Left out: every one no agent has. */
  ids?: string[] | undefined;
}

/** What became of an answer that was sent, in the words the page's client uses (ReviewClient.answers). */
export type Outcome = { delivered: true; closed: false; sent?: number } | { delivered: true; asked: number };

interface Staged {
  ticket: string;
  text: string;
  /** For an approval: the change set it approves. */
  approves?: string;
  /** Marks what was sent. Run once, when the conversation has the text. */
  settle(): Promise<Outcome>;
}

/** Proposals kept that were never sent, and outcomes kept for a host that asks again; past this the oldest go. */
const KEEP = 32;
/** Who has the follow-ups a conversation was given, as the page says it. */
const BY = 'An agent';

export class Proposals {
  private readonly engine: ReviewEngine;
  private readonly staged = new Map<string, Staged>();
  private readonly settled = new Map<string, Promise<Outcome>>();

  constructor(engine: ReviewEngine) {
    this.engine = engine;
  }

  /** Stages an answer: its text, for the reviewer to see before it is sent. Nothing is marked. */
  async prepare(proposal: Proposal): Promise<{ ticket: string; text: string }> {
    const staged = await (proposal.decision === 'asked' ? this.followups(proposal) : proposal.decision === 'approved' ? this.approval(proposal) : this.comments(proposal));
    // Staged again, it is among the newest.
    this.staged.delete(staged.ticket);
    this.staged.set(staged.ticket, staged);
    trim(this.staged);
    return { ticket: staged.ticket, text: staged.text };
  }

  /** The conversation has the text of this ticket: marks what was in it, once however often it is said. */
  ack(ticket: string): Promise<Outcome> {
    const staged = this.staged.get(ticket);
    if (!staged) return this.settled.get(ticket) ?? Promise.reject(new Error('This answer is not held here any more, so nothing was marked as sent.'));
    const outcome = staged.settle();
    this.staged.delete(ticket);
    this.settled.set(ticket, outcome);
    trim(this.settled);
    // Not marked after all: the host may say it again.
    outcome.catch(() => {
      this.settled.delete(ticket);
      this.staged.set(ticket, staged);
    });
    return outcome;
  }

  /** The ticket of what the review keeps: these comments or follow-ups, each at the revision it is at, as this text. */
  private ticketOf(review: string, decision: Decision, revisions: string[][], text: string): string {
    return createHash('sha256').update(JSON.stringify([review, decision, revisions, text])).digest('base64url');
  }

  private async approval({ changeSetId }: Proposal): Promise<Staged> {
    if ((await this.engine.feedback(changeSetId)).comments.length) throw new Error('There are comments that have not been sent. Send them, or remove them, to approve with none.');
    // Approval is of the change as it was shown: of another, it is another answer.
    const before = [...this.staged.values()].find((s) => s.approves === changeSetId);
    return before ?? { ticket: randomBytes(32).toString('base64url'), approves: changeSetId, text: APPROVED, settle: async () => ({ delivered: true, closed: false }) };
  }

  private async comments({ changeSetId }: Proposal): Promise<Staged> {
    // The review it is staged in is the one marked, whichever was opened since: on a detached head, committed work and all of it are two.
    const kept = this.engine.kept(changeSetId);
    const { comments, markdown } = await this.engine.feedback(changeSetId);
    if (!comments.length) throw new Error('There are no comments to send.');
    const text = markdown.trimEnd();
    return {
      ticket: this.ticketOf(kept.file, 'commented', comments.map((c) => [c.id, c.at, c.body]), text),
      text,
      settle: async () => {
        // One reworded since, here or by another process, is not what was sent: it stays, to be sent as it now reads.
        await kept.markSentAs(comments, 'conversation');
        return { delivered: true, closed: false, sent: comments.length };
      },
    };
  }

  private async followups({ changeSetId, ids }: Proposal): Promise<Staged> {
    const kept = this.engine.kept(changeSetId);
    const threads = await this.engine.threads(changeSetId);
    const all = threads.flatMap((t) => t.followups);
    for (const id of ids ?? []) {
      const f = all.find((x) => x.id === id);
      if (!f) throw new Error('That follow-up is not in this review any more.');
      if (f.state === 'answered') throw new Error('That follow-up has its reply: write another to ask more.');
    }
    const asked = all.filter((f) => (ids ? ids.includes(f.id) : f.state === 'draft' || f.state === 'asked'));
    if (!asked.length) throw new Error('There are no follow-ups to ask.');
    // As they read once they are asked, which they are only when the conversation has them.
    const given = followupsOf(threads.map((t) => ({ ...t, followups: t.followups.map((f) => (asked.includes(f) ? { ...f, state: 'asked' as const } : f)).filter((f) => f.state === 'answered' || asked.some((a) => a.id === f.id)) })));
    const text = `${given.length === 1 ? 'A follow-up' : `${given.length} follow-ups`} the user asked in the review:\n\n${followupsText(given)}\n\n${REPLY_TO_FOLLOWUPS}`;
    return {
      // When an agent last had it is part of it: asking again after that is another question.
      ticket: this.ticketOf(kept.file, 'asked', asked.map((f) => [f.id, f.at, f.body, f.taken ?? '']), text),
      text,
      settle: async () => {
        await kept.handFollowups(asked.map(({ id, body }) => ({ id, body })), BY);
        return { delivered: true, asked: asked.length };
      },
    };
  }
}

function trim(map: Map<string, unknown>): void {
  for (const key of map.keys()) if (map.size > KEEP) map.delete(key);
}
