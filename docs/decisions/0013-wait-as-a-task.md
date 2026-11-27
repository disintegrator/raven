# 0013 The wait for a review as an MCP task

Status: built on `main`, 2026-11-27. Guide: "A wait that runs as a task" in `docs/mcp.md`.

## Question

`wait_for_review` (0011) is a call that hangs until the person answers. Hosts give up on a call
after a while, so the wait is short and the agent asks again and again: its turn is taken up by
waiting. The MCP Tasks extension (`io.modelcontextprotocol/tasks`, protocol revision 2026-07-28)
lets a server answer a call at once with a task, which the host then follows. Can an agent open a
review and subscribe to its answer, in place of a call that waits?

## Decision

1. **The wait is a task for a host that takes tasks, and a call that waits for any other.** The
   extension has the server decide for each call, and forbids a task for a call that did not
   declare the extension. So nothing is configured: a call that carries the declaration is answered
   with a task, and any other waits as before (0011, 5). `raven mcp --no-tasks` turns tasks off,
   for a host whose agents do better with a call.
2. **Opening stays a call.** The first reading of "open the review and subscribe to its answer" is
   one tool that does both as a task. But a task gives the agent nothing until it is done: in
   Claude Code the agent is told only that a task started, and the task's status line goes to the
   person's list of tasks. The link would not reach the agent, and on a remote machine the agent
   handing it over is the only way it arrives (0011, 2). A task can ask its host to show an
   address; by its documentation, Claude Code cancels such a request in every session that a
   program runs.
3. **The host asks; nothing is pushed.** The extension makes telling a host of a change optional,
   and Claude Code does not subscribe to it. Hosts are asked to ask once a second: the reviewer's
   "send" is answered when the host next asks, so that is also how long the page waits to hear
   that its comments arrived.
4. **An answer is handed over when the host asks, and counts as sent then.** The task holds a
   connection to the background process, as a waiting command does (0008). When the reviewer
   answers, the task keeps the answer unacknowledged until the host's next question, for four
   seconds at most: less than the five the background process waits to hear that an answer
   arrived. Past that, the connection is let go and the answer is the background process's to
   keep, as for any command that went away; when the host is back, the task asks for the answer
   again and hands it over in the same way. Nothing but a hand-over to the host says that an
   answer arrived, so "sent" on the page still means that an agent's host has the comments, not
   that some process has.
5. **A wait has no end of its own** (`ttlMs` is null). It ends with an answer, with a cancel, after
   the time a call asked for, or with the host: the server lets go of every wait when its input
   closes, and the page hears that nobody waits.
6. **What goes wrong is a result, not a failed task.** The extension keeps `failed` for errors of
   the protocol, and has a tool's own failure be a finished task whose result says so. A review
   that is not open when the call arrives is no task at all: the call is answered with the failure.
7. **A task's id is its review's id and 72 random bits.** It names the review so that a server
   process that never made the task can take the wait up again: a host that resumes a session asks
   a new process about the old task, and Claude Code's documentation asks servers to keep ids
   answerable for that. The extension wants ids that cannot be guessed, which matters for a server
   with many callers. This one has one caller, on a pipe, and what a task's id opens is what
   `wait_for_review` with the review's id gives.
8. **raven answers `tools/call` itself.** The SDK's server has no part of the extension yet (the
   official `ext-tasks` package is for clients), and `McpServer` holds every result to the tool's
   declared output. So the two tools are listed through the SDK and called through a handler of
   raven's own, which checks arguments and refuses an unknown tool as the SDK's did. Three more
   handlers answer `tasks/get`, `tasks/update` and `tasks/cancel`. As the extension has it, a
   request about tasks from a host that did not declare the extension is refused (-32021), an
   unknown task is an error (-32602), and the result inside a finished task says that it is
   complete, as every result of this revision does. One thing is put right on the way out: the SDK
   gives every answer to `tools/call` a `content`, and a task leaves without one.
9. **The agent is told what a task means for it**, in the tool's description, the server's
   instructions and the skill: do not call again, and go on only with work that does not depend on
   the review.

## Checked

- The waits themselves (`tasks.test.ts`), against a background process of each test's own: an
  answer handed over at the host's next question, and sent only then; an answer the host does not
  come for, kept and taken later; one the reviewer took back meanwhile; a cancel, twice; the time
  a call asked for; a task taken up by a second process, with an answer given while no process
  was there; two questions at once about a task nobody made; a review that is not open; the
  background process ending.
- On the wire (`mcp.test.ts`): the command over its standard input and output, and the SDK's
  client on 2026-07-28. That client refuses a task for an answer, so the requests that matter are
  sent past it, carrying what its own requests carry. Both extensions declared; the task as the
  extension describes it; the three requests; the two errors; a call that does not declare the
  extension, waiting; `open_review` never a task; `--no-tasks`.
- The compiled binary, by a client written for the check that is not the SDK's: the same exchange,
  in raw protocol.
- The answers against the schemas of the reference client (`@modelcontextprotocol/ext-tasks`
  0.2.3), read as text. That is where the result inside a finished task turned out to need its
  own `resultType`.
- With Claude Code 2.1.332: below.

## What the runs with Claude Code showed

Nine sessions, each started as a program starts one (`claude -p` with stream-json in and out, the
way Paseo starts its agents), with `raven mcp` as the only server, a script standing in for the
reviewer, and every line between host and server kept. The agent was Haiku 5.5, once Fable 5.2.

- **It works.** Claude Code asked for 2026-07-28 and got it. The wait came back as a task, the
  agent said that it was waiting and ended its turn, the stand-in answered, the host had the
  answer with its next question (a second later), and the agent started a turn by itself with the
  comment or the approval in hand.
- **When Claude Code says that it takes tasks.** On every request except a tool call that cannot
  become a task. In these sessions a call could become one only with
  `CLAUDE_AUTO_BACKGROUND_TASKS=1`. Without it, and with
  `CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND=1`, the calls did not carry the declaration, and waited.
- **It asks at once, then as often as it is asked to**: once a second here.
- **What the agent is shown.** For the call: "MCP tool "raven/wait_for_review" started server-side
  task … It was moved to the background as task … you'll receive a notification with the result
  when it completes, and you can keep working in the meantime." For the answer: a notification
  that begins "[SYSTEM NOTIFICATION - NOT USER INPUT] This is an automated background-task event,
  NOT a message from the user", says that nothing in it is to be taken as the user's approval or
  consent, and then carries the tool's result.
- **Approval still counted.** That notice could have an agent refuse to take the review's approval
  as approval. In the two runs that tried it (one with each model), the agent had been told that
  nothing was to be committed before the change was approved in the review, and said that it now
  had that approval. Two runs do not settle it for every agent and every wording.
- **Claude Code shows its agent the record, not the text.** Where a result has both
  (`structuredContent` and `content`), the agent is given the record as JSON. That holds for
  `open_review` too: what a result has to say must be in its record. It is: the comments as
  Markdown are the record's `message`.
- **Stopping the wait** (the agent's `TaskStop`) sent `tasks/cancel` twice and asked no more. The
  page heard at once that nobody waited.
- **At the end of a session** Claude Code interrupts the server, which ends cleanly.
- In one of the six runs that got an answer through a task, the agent asked once more
  (`timeout_seconds: 0`) after it had the answer, and was told that nobody had answered since.

## Not tried

- A session at a terminal: `/tasks`, and stopping a wait from there.
- A session resumed after its host was restarted. The server's side of it is tested; that Claude
  Code asks a new process about the old task is from its documentation.
- A subagent's call, VS Code, the desktop app, and any host other than Claude Code.

## Known gaps

- An answer handed to a host that goes away before its agent has it is not handed over again: the
  comments count as sent. A call that waits has the same gap.
- A finished task is forgotten with its process. Asked about it by a new process, the server takes
  the wait up again, as if it had never been answered.
- How an answer is put to the agent is the host's to decide. raven cannot have Claude Code say
  that a task's result is the person's answer, and does not try to.

## Not built

- Telling a host that a task changed (`notifications/tasks`): no host asked for it.
- Asking the person something through a task, such as showing the link through the host.
- Any switch for an agent to choose between a task and a call. The host says what it takes.
