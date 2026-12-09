# 0026 Follow-ups under notes, and an agent's replies

Status: built, 2026-12-09, on branch `note-follow-ups`. Adds to decisions 0014 and 0017. Asked for
by the user. Guides: "Follow-ups" in `docs/mcp.md` and in the raven skill; the record is in
`docs/records.md`.

## Question

A line of inquiry explains a change, and asks nothing (decision 0014). The user wanted to answer
back: to stage follow-up questions or remarks under notes, send them all at once, and read the
agent's replies under the notes, for as many rounds as a thread takes, each carrying the whole of
what was said before, and without getting in the way of the review's comments, its answer, or the
user's own notes.

## Decision

1. **Under any note, and under a line of inquiry's summary.** A follow-up can be written under an
   agent's note, under the reviewer's own, and in the panel a line of inquiry opens with. Not on a
   line with no note: that is a comment.
2. **Drafts, then one Ask.** A follow-up is kept as a draft. The bar under the header says how many
   wait to be asked and what asking does; its button asks them all. Asking takes nothing else with
   it: comments stay unsent, and the answer stays unanswered.
3. **One at a time under a note.** A thread takes its next follow-up once the last has its reply.
   Until an agent has it, the reviewer can change a follow-up or take it away. Once an agent has it,
   it stays as it was asked.
4. **A queue, not an interruption.** The reviewer can ask while the agent works:
   - an agent waiting in `wait_for_review` is given follow-ups at once, as an answer of their own
     (decision `asked`);
   - an agent at work is given those asked meanwhile with the result of its next
     `reply_to_followups`, and from then on they are its own;
   - otherwise they wait for its next `wait_for_review`;
   - follow-ups also go along with the review's answer, its comments or approval, when both are
     there.

   On a host that runs tools as tasks, no agent has to remember to wait: `add_inquiry` and
   `reply_to_followups` are the wait. Each writes what it was given, then comes back as a task that
   ends with what the user does next (follow-ups, or the review's answer), saying again what the
   call did, as the host shows the agent nothing of a call that became a task until it ends. A
   reply that was given follow-ups asked meanwhile comes back at once with them instead, and its
   own reply is then the wait. One wait of an agent's runs on a review at a time: a call that would
   start a second says the first runs (two would each be given the same follow-ups). A task can end
   only once, and nothing reaches the model while it runs (MCP Events, which could, are known to no
   host yet), so a wait is one round. Anywhere else, `add_inquiry` says there is nothing to wait
   for, and to call `wait_for_review` when the user says they have asked.
5. **Each follow-up carries its context.** The agent is given the note, or the summary, the code
   the note is about, and what was asked and replied under it before. A note written in another
   session, or since changed, is still understood.
6. **Replies are Markdown; follow-ups are plain text.** A follow-up is set as a note is, with `code`
   in backticks; a reply is drawn as a summary is, diagrams included, and checked as one is: a reply
   with a diagram that cannot be drawn is refused, and nothing is written.
7. **`reply_to_followups`** writes an agent's replies, several at once, by follow-up id. A follow-up
   the user took away, one never asked, or one with a reply already refuses the whole call, by id.
   The result tells the agent to call `wait_for_review` again.
8. **Code changes only when asked for.** A follow-up is a question about the change, not a comment to
   act on. The agent changes code only when a follow-up asks for a change, and says in its reply what
   it changed and where.
9. **Ask again.** A follow-up an agent took and never replied to (its session ended, say) can be
   asked again from the page, and the next agent that asks is given it.
10. **A thread outlives its note.** The record keeps the note as it read when the thread began.
    When the note is taken out, or its line of inquiry written anew without it, the thread is shown
    in its line of inquiry's panel, with the note as it read, and can go on there.
11. **Only an agent that takes follow-ups is given them, and only then does the page offer them.**
    `raven mcp` says it takes them when it opens a review, waits, or replies. `raven review`, which
    has nowhere to put a reply, is never given one: a follow-up asked while it waits waits for an
    agent. `raven serve` offers none.
12. **A record of its own: `raven.threads`**, a log appended to, one event a line, beside the review
    log and the notes. Writes are made one at a time in a process; reading it again each time lets
    two processes add to it, and a line cut short is skipped.
13. **A shared file carries the threads**, to read. Its reader can write none.

## Left out

- A question on a line with no note.
- Waking an agent that is not waiting. A Paseo agent, and any whose host does not run the wait as
  a task, has follow-ups when it next calls `wait_for_review` or `reply_to_followups`. Telling it to
  look is the user's.
- Several follow-ups in a row under one note, before a reply.
- Closing a thread, and a list of every thread in one place.
- Threads on a line of inquiry that has been taken out: the record keeps them, the page shows none.
- MCP Events, and Claude Code's channels: neither reaches an agent that is idle any better than a
  wait that runs as a task.

## Checked

- `core/test/threads.test.ts`: a thread from draft to reply, as the log records it; a reply refused
  whole; asking again, and taking away; a line of inquiry written again keeps its stops' ids, and a
  moved note leaves its thread gone; two processes, a torn line, and a newer version refused.
- `cli/test/mcp.test.ts`: follow-ups through `wait_for_review` (alone, and with comments), replies,
  follow-ups asked while an agent works coming back with its reply, asking again, every refusal; a
  `raven review` waiting on the same review never given one; a task ended by a follow-up.
- `ui/test/threads.test.ts`: the words and the choices the page makes.
- `cli/test/threads.test.ts`, in Chrome, on the background process with an agent: written, changed,
  asked to a waiting agent, the reply drawn as Markdown and announced; on a summary, let go with
  Escape, taken away, asked again; a thread whose note has gone, in the panel; a shared file showing
  the threads with nothing to write.
- `cli/test/share.test.ts`: a shared file keeps the threads. The viewer every shared file carries
  grew from 767,877 bytes to 777,472 with the threads' parts (9,595 more), past the limit the test
  kept (772,000: 5% over the 735 KB of 2026-12-06). The limit is now 816,000: 5% over the new size.

## Tried with a real host

Claude Code 2.1.340, headless (`claude -p`, stream-json in and out), with `raven mcp` from this
branch, on a scratch review of a change that adds `Two`. A script stood in for the user: it asked
the agent to explain `Two`, then asked a follow-up under one of its notes, and once that had its
reply, another under its summary. Haiku and Opus, each with tasks on and off.

- **Tasks on** (`CLAUDE_AUTO_BACKGROUND_TASKS=1`). At first, Haiku wrote its line of inquiry and
  stopped: `add_inquiry`'s result said there was no answer to wait for, and it went by that, not by
  the server's instructions. With the result as point 4 has it, both started a wait once they had
  explained, and had each follow-up within a second of its Ask: each replied, and started a wait
  again, unprompted. Nothing held them up between rounds.
- **Tasks off.** Neither waited after explaining. Told a follow-up was asked, each called
  `wait_for_review`, had it at once, replied, and waited again, and that wait took the next
  follow-up the moment it was asked. After the last reply, Haiku waited out one more call (50
  seconds) and Opus two, and then each said what it had replied, and stopped.
- Headless, the link that `wait_for_review` asks the host to show the user (a URL elicitation, the
  first time) reaches whatever drives Claude Code as a `control_request`, and holds the session until
  it is answered.

## Not tried

- Claude Code in a terminal; a Paseo agent (Claude Code headless, without tasks, as above); other
  hosts.
- Safari, Firefox.
