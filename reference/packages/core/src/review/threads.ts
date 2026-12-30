// The reviewer's follow-ups on notes, and an agent's replies (decision 0026), as the threads log
// keeps them: one event a line, appended as they happen. Here, the events and the threads they add
// up to, as plain data: review/store.ts keeps the log, and the engine says what may be written.
//
// A follow-up is written (a draft), may be reworded or taken away while no agent has it, is asked,
// is taken by an agent, and is replied to. One that an agent took and never replied to can be asked
// again. Reading the log from the top gives every thread as it stands, whatever order two processes
// wrote their events in: an event that no longer fits (a reply to a follow-up taken away meanwhile)
// is passed over.
import type { Followup, Inquiry, Thread, ThreadAbout, ThreadOn } from '@raven/protocol';

export type ThreadEvent =
  /** A thread is begun on a note, or on a line of inquiry's panel, with what that said then. */
  | { t: 'thread'; at: string; id: string; on: ThreadOn; about: ThreadAbout }
  /** A follow-up is written in a thread, or reworded: the same id again. */
  | { t: 'followup'; at: string; id: string; thread: string; body: string; author?: string }
  | { t: 'followup.remove'; at: string; id: string }
  /** These follow-ups are asked: for the first time, or again. */
  | { t: 'asked'; at: string; ids: string[] }
  /** An agent has them. */
  | { t: 'taken'; at: string; ids: string[]; by: string }
  /** An agent replied to one, in Markdown. */
  | { t: 'reply'; at: string; to: string; body: string; author: string };

/** Is a follow-up still the reviewer's to reword or take away? Until an agent has it. */
export const isOpen = (f: Followup) => f.state === 'draft' || f.state === 'asked';

/** Do two threads hang from the same place? */
export const sameOn = (a: ThreadOn, b: ThreadOn) => a.inquiry === b.inquiry && (a.stop ?? '') === (b.stop ?? '');

/**
 * Every thread the events add up to, in the order they were begun, each with its follow-ups in the
 * order they were written. A thread whose follow-ups were all taken away is among them, empty: a
 * new follow-up in the same place goes on in it.
 */
export function replay(events: readonly ThreadEvent[]): Thread[] {
  const threads = new Map<string, Thread>();
  const followups = new Map<string, { thread: Thread; followup: Followup }>();
  const removed = new Set<string>();
  for (const e of events) {
    switch (e.t) {
      case 'thread':
        if (!threads.has(e.id)) threads.set(e.id, { id: e.id, on: e.on, about: e.about, at: e.at, followups: [] });
        break;
      case 'followup': {
        if (removed.has(e.id)) break;
        const known = followups.get(e.id);
        if (known) {
          // Reworded, while no agent has it: what an agent was given is what it reads.
          if (isOpen(known.followup)) Object.assign(known.followup, { body: e.body, at: e.at });
          break;
        }
        const thread = threads.get(e.thread);
        if (!thread) break;
        const followup: Followup = { id: e.id, body: e.body, at: e.at, ...(e.author ? { author: e.author } : {}), state: 'draft' };
        thread.followups.push(followup);
        followups.set(e.id, { thread, followup });
        break;
      }
      case 'followup.remove': {
        const known = followups.get(e.id);
        if (!known || !isOpen(known.followup)) break;
        known.thread.followups = known.thread.followups.filter((f) => f.id !== e.id);
        followups.delete(e.id);
        removed.add(e.id);
        break;
      }
      case 'asked':
        for (const id of e.ids) {
          const f = followups.get(id)?.followup;
          if (!f || f.state === 'answered') continue;
          // Asked again: whoever took it before is forgotten, and the next agent to ask has it.
          f.state = 'asked';
          f.asked = e.at;
          delete f.taken;
          delete f.takenBy;
        }
        break;
      case 'taken':
        for (const id of e.ids) {
          const f = followups.get(id)?.followup;
          if (!f || f.state !== 'asked') continue;
          f.state = 'taken';
          f.taken = e.at;
          f.takenBy = e.by;
        }
        break;
      case 'reply': {
        const f = followups.get(e.to)?.followup;
        // A reply is to a follow-up that was asked, and has none yet: a draft was given to nobody.
        if (!f || f.state === 'draft' || f.state === 'answered') break;
        f.state = 'answered';
        f.reply = { body: e.body, at: e.at, author: e.author };
        break;
      }
    }
  }
  return [...threads.values()];
}

/** The live stop or line of inquiry a thread hangs from, when it is still in the review. */
function liveOf(inquiries: readonly Inquiry[], on: ThreadOn): { inquiry: Inquiry; stop?: Inquiry['stops'][number] } | undefined {
  const inquiry = inquiries.find((q) => q.id === on.inquiry);
  if (!inquiry) return undefined;
  if (on.stop === undefined) return { inquiry };
  const stop = inquiry.stops.find((s) => s.id === on.stop);
  return stop ? { inquiry, stop } : undefined;
}

/**
 * What a thread hanging from this place is about, as the notes read now. Throws when the note, or
 * the line of inquiry, is not in the review.
 */
export function aboutOf(inquiries: readonly Inquiry[], on: ThreadOn): ThreadAbout {
  const live = liveOf(inquiries, on);
  if (!live) throw new Error(on.stop === undefined ? 'That line of inquiry is not in this review any more.' : 'That note is not in this review any more.');
  const { inquiry, stop } = live;
  if (!stop) return { title: inquiry.title, ...(inquiry.summary ? { summary: inquiry.summary } : {}), author: inquiry.author };
  return {
    title: inquiry.title, path: stop.path,
    ...(stop.line !== undefined ? { line: stop.line } : {}), ...(stop.endLine !== undefined ? { endLine: stop.endLine } : {}),
    note: stop.body, ...(stop.quote !== undefined ? { code: stop.quote } : {}), author: stop.author ?? inquiry.author,
  };
}

/**
 * The threads as they are given out: those with a follow-up, each about its note as it reads now,
 * or, when the note or its line of inquiry has gone, about what it said then, and saying so.
 */
export function given(threads: readonly Thread[], inquiries: readonly Inquiry[]): Thread[] {
  return threads.flatMap((t) => {
    if (!t.followups.length) return [];
    const live = liveOf(inquiries, t.on);
    return [live ? { ...t, about: aboutOf(inquiries, t.on) } : { ...t, gone: true }];
  });
}
