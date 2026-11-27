# 0011 An MCP server: `raven mcp`

Status: built on `main`, 2026-11-27. Guide: `docs/mcp.md`.

## Question

An agent asks for a review by running `raven review` and reading what it prints (0007). That takes
a shell, a way to keep a command running in the background, and care to show the link in time: the
skill that came with the command (`skills/raven-review`, since replaced: 0012) was mostly
instructions for that. Hosts that speak the Model Context Protocol give agents tools instead. What
does raven offer them?

## Decision

1. **`raven mcp` serves MCP on standard input and output**, built on the official TypeScript SDK
   (`@modelcontextprotocol/server` 2.x). The SDK serves hosts of the 2025 protocol revisions and of
   2026-07-28 from the same tools, and decides which from how the host opens.
2. **Two tools, not one**: `open_review` returns where the review's page is, and `wait_for_review`
   waits for its answer. A tool's result reaches the agent only when the tool ends, so one tool
   that opened the page and waited would hold the link back for as long as it waited. On a machine
   with a browser the page opens by itself, as with the command; on a remote one, the agent handing
   over the link is the only way it arrives.
3. **The server holds nothing.** It asks the background process (0008), as the command does, and
   starts it when needed. The protocol between them gained what the tools need: asking where a
   page is without waiting on it; waiting on an open review by the id of its page; and a name for
   who waits, so the page says "An agent is waiting for your answer".
4. **A review is named by its page's id.** `open_review` returns it and `wait_for_review` takes
   it. Naming it by folder, base and head, as the command does, would have a call that left one of
   them out wait on another page than the one the person answers.
5. **A wait is short unless told otherwise**: 50 seconds. The SDK's own client gives up on a call
   after 60 seconds, and several hosts keep that. A wait that ends says that nobody has answered
   and to call again, which every host can deal with; a call the host gives up on is an error.
   `raven mcp --wait <minutes>` sets a longer wait for a host that lets a call run long, an agent
   can ask for one in a call, and a waiting call tells a host that asked for progress that it still
   waits. To a host that takes tasks, the wait has since become a task instead: 0013.
6. **Nothing is lost when a call ends early.** The wait is one connection to the background
   process. When the time runs out, the host cancels the call, or the host goes away, the
   connection ends: the process knows nobody waits, and an answer given later is kept for the next
   call.
7. **Comments count as sent when the server has them**, which is when it says so to the
   background process, just before it hands them to the host.
8. **A result is said twice**: as text, which is what an agent reads, and as a record with a
   declared shape, for a host that wants one. What cannot be done (a folder that is no repository,
   a review that is gone) is a result too, marked as an error, in a sentence the agent can act on.
9. **Standard output is the protocol's.** Nothing the command does on the way to serving writes to
   it; the background process it starts writes to its log.
10. **Only the review is offered.** No tool reads a change or looks names up. Every tool is
    described to every agent in every session, so each one has to earn its room. And lookups must
    not run in this process: it would start language servers of its own beside the ones the pages
    use, each within its own memory budget. They belong in the background process, behind one more
    kind of request, when they are wanted.

## Checked

- Through the SDK's own client, joined to the server in the test's process, each test with a
  background process of its own: the tools and what they say of themselves; the same page for a
  checkout whoever asks, the command included; a wait that ends unanswered; comments sent while a
  call waits, marked as sent after; approval kept for the next call; a call the host gives up on,
  and the answer given after it reaching the next; progress while waiting; a review that is gone.
- The waiting, giving up and progress again on the 2026-07-28 revision.
- The command over its real standard input and output, for a host of each revision: the tools, a
  review opened and answered, the process ending with its host and the page hearing that nobody
  waits, and nothing written beside the protocol.
- Once with the compiled binary: the tools are listed and answer.

Not tried at the time: a host other than the SDK's client. Claude Code has been pointed at it
since: 0013.

## Not built

- Tools for the engine's reads: what a change holds, a name's definition and references.
- Showing the link through the host itself. The protocol has a way for a server to ask a host to
  show an address; the 2026-07-28 revision replaced how it is asked, and hosts differ in whether
  they do it. The agent hands the link over instead.
- The folder to review taken from what the host says its workspace is.
