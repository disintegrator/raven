# raven for agents: the MCP server

> This is the TypeScript reference. The Blood program also provides `reply_to_comments` to
> answer and resolve comments in Raven. See the [current MCP guide](../blood/docs/agents.md#the-mcp-server).

`raven mcp` serves raven to an agent's host over the
[Model Context Protocol](https://modelcontextprotocol.io), on standard input and output. An agent
whose host speaks MCP then asks you for a review with a tool call, and has your answer as the
tool's result. It is the same review `raven review` asks for (`docs/review-command.md`), without a
shell.

## Adding it to a host

Claude Code:

```sh
claude mcp add raven -- raven mcp                  # this project
claude mcp add --scope user raven -- raven mcp     # every project
```

A host that reads the usual configuration file:

```json
{ "mcpServers": { "raven": { "command": "raven", "args": ["mcp"] } } }
```

The host starts `raven mcp` itself, so `raven` must be on the host's `PATH` (see "Setting it up" in
`docs/review-command.md`), or be named by its full path.

## The tools

| Tool | Does |
|---|---|
| `open_review` | Opens the review of a checkout and returns the link to its page |
| `wait_for_review` | Waits for your answer to an open review, and returns it, with any follow-ups you asked |
| `reply_to_followups` | Writes the agent's replies to your follow-ups, under them |
| `describe_review` | Says what an open review holds: its files, and the changed declarations with their lines |
| `add_inquiry` | Writes an explanation into an open review, for you to walk there |
| `remove_inquiry` | Takes lines of inquiry out of an open review, by id |
| `order_inquiries` | Sets the order an open review's outline lists its lines of inquiry in |
| `check_diagram` | Checks that Mermaid diagrams can be drawn, before they go in a summary |
| `focus_review` | Folds runs of changed lines that need no reading away, each with why |
| `configure_review` | Sets the view every page open on the review shows: Focus, Diff or File |

They are two because a tool's result reaches the agent only when the tool ends: the link has to be
in your hands before anybody waits on it. A review goes like this:

1. The agent calls `open_review` for the checkout it worked in. It gets the link and a `review_id`,
   and gives you the link. On a machine with a browser, the page also opens there.
2. The agent calls `wait_for_review` with the `review_id`. For as long as it waits, the page says
   "An agent is waiting for your answer".
3. You review, and press **Answer**. The agent has your comments as Markdown (each with its file,
   its line and the code it is about), or that you approved with none.

How the agent waits depends on its host. Where the host takes tasks, the wait runs in the
background and the host brings the agent your answer: "A wait that runs as a task". Anywhere else
the call itself waits, a while at a time: "How long a call waits".

`open_review` takes the folder (default: the one the host started the server in), and optionally
`base`, `head` and `title`, as `raven review` does. Asked again for the same checkout, it returns
the same page, with your marks and comments as you left them.

`describe_review` and `add_inquiry` are for explaining a change, not for reviewing it: "Having a
change explained" below; `reply_to_followups` answers what you ask about it: "Follow-ups" below.
The last two shape what the review shows: "A focused review" below.

## Getting the link to you

The agent is meant to write the link in its reply before it waits. `open_review` says so in its
text, and again in the `next` field of its record, because Claude Code shows an agent a result's
record and not its text. Agents still skip it: in a run of Claude Code without a terminal (as Paseo
starts it), Haiku and Opus both went straight from `open_review` to `wait_for_review`, and gave the
link only after the wait. Each progress message of a waiting call names the link too.

Where the host can show you a link itself, raven does not rely on the agent. Before the first wait
on a review, `wait_for_review` asks the host to show you its link (a URL elicitation: on the
2026-07-28 revision an `input_required` result, on the 2025 revisions an `elicitation/create`
request that the SDK sends). The host calls again with your answer, and the wait goes on, whatever
you answered. Each review's link is shown once, and not at all when the page already opened in a
browser on this machine.

| Host | What you see |
|---|---|
| Claude Code in a terminal | A dialog with the link: **Open in browser**, **I'm done, continue** or **Decline**. Continue, and the wait goes on (as a task) |
| opencode | A dialog with the link: open or copy it, confirm, and submit |
| Claude Code without a terminal, and Paseo | Nothing: the request is declined at once, and the wait goes on |

The dialog holds the agent's call until you answer it, and while it is up it takes the keyboard.

## Having a change explained

Ask the agent a question about the change: "explain to me how renewal works in this PR". It answers
in the review itself, as a line of inquiry: the answer, written in Markdown, and the places in the
code that show it, each with a note.

1. The agent calls `open_review`, and gives you the link if you do not have it.
2. It calls `describe_review` to learn what the review compares, its files, and the changed
   declarations with their lines; then it reads the code.
3. It calls `add_inquiry` with a title (your question), a summary (the answer, in Markdown, where
   a `mermaid` code block is drawn as a diagram, of any kind: decision 0019), and the stops in the order to read them. A stop is a file and its lines, with a note; with no line, the note is about
   the file as a whole. A file the change did not touch can be a stop. When the stops are steps to
   follow in order, it sets `numbered`, and each note shows its number ("2 / 5") so you keep your
   place.
4. The page says that a line of inquiry was written, and lists it at the top of the outline. Click
   it to walk it: it opens on a lane of its own, below the file you were in, with a panel that shows
   the summary as Markdown and lists the stops, and then its stops as a line of panes after it, each
   with its note under the lines it is about. Stops that go on down one file share its pane, with
   every line they are about; a stop elsewhere, back up the file or far below starts another
   (decision 0020). **Next stop** and **Previous stop** on a note lead along, and **Back to the
   start** on the first goes back to the panel.

What holds:

- **It explains, and asks nothing.** A note is not a comment. It is never sent, never counts as
  viewed, and is no part of the review's answer. You can ask about it: "Follow-ups" below.
- **Every stop is checked.** One that names a file or lines that are not in the checkout is refused,
  and the agent is told which, so it can put it right.
- **Notes are signed.** An agent's say "An agent". You can add your own: write on a line as for a
  comment and press **Keep as a note**. Yours carry the name git signs your commits with, go on the
  line of inquiry you are walking, or on one of your own called "Notes", and are not sent to anybody.
- **They stay when the code moves on.** A note whose lines no longer read as they did is kept, and
  says that the lines have changed since.
- **Written again, an inquiry is replaced.** The agent can refine one by writing it again under the
  same title. **Remove** on a note, or "Remove it from this review" in its panel, takes them away;
  the agent takes a whole one away with `remove_inquiry`.
- **The agent sets their order.** The outline lists them in the order they were written, a new one
  last; `order_inquiries` puts them in another, the one to read first at the top (decision 0024).
- **They go with a shared file**, with the code each stop shows.

## Follow-ups

Under any note, the agent's or your own, and under a line of inquiry's summary, you can write a
follow-up: a question about what it says, or a remark (decision 0026). **Follow up** under the note
opens a field; what you write there is kept as a draft, which you can change or take away. When you
have written all you want to, **Ask** in the bar under the header asks them all at once. Asking sends
nothing else: your comments stay unsent, and the review stays unanswered.

The agent replies under each, in Markdown, and the page says when a reply arrives. Under a note you
can then ask again, for as many rounds as it takes. One follow-up at a time waits for its reply under
a note; under other notes, you write as many as you like.

How a follow-up reaches the agent:

- **It waits in `wait_for_review`:** it has your follow-ups at once, as an answer of their own
  (`decision` is `asked`), or with your comments or approval when you give both.
- **It is at work:** follow-ups asked meanwhile come back with the result of its next
  `reply_to_followups`, and are its own from then on.
- **Neither:** they wait for its next `wait_for_review`. On a host that runs tools as tasks, an
  agent is never without a wait once it has explained: `add_inquiry` and `reply_to_followups` come
  back as a wait of their own, a task that ends with your next follow-ups or your answer. Anywhere
  else, an agent that is not waiting hears nothing: tell it to look.

Each follow-up comes with the note, or the summary, the code the note is about, and what was asked
and replied under it before. So an agent of another session, or a note you changed since, is no
obstacle. An agent changes code only when a follow-up asks for a change, and says in its reply what
it changed.

What holds:

- **Until an agent has it, a follow-up is yours to change.** After, it stays as it was asked. One an
  agent took and never replied to (its session ended, say) can be asked again: **Ask again** under
  it.
- **A thread outlives its note.** When a note goes, or its line of inquiry is written anew without
  it, the thread stays, in the line of inquiry's panel, with the note as it read.
- **Only an agent is given them.** `raven review` in a shell, waiting on the same page, is not: a
  follow-up asked while it waits waits for an agent. The page offers follow-ups once an agent has
  opened the review through these tools.
- **They go with a shared file**, to read.

## A focused review

A large change made by an agent is often mostly churn: imports, a rename at every call, the same
edit in many places. The agent that made it knows which lines those are, so it can fold them away,
and you read what carries meaning. That is the Focus view, which a review opens in unless your
settings say otherwise (`[review]` in `docs/settings.md`).

1. The agent calls `describe_review`, which lists for each file the runs of lines it adds and
   removes.
2. It calls `focus_review` with runs of those lines, each with a few words of why. Each call
   replaces the folds before it.
3. In the page, each run is one row: "2 changed lines folded: the rename of `getUser` to `loadUser`,
   at a call". Press it and its lines are back where it stood. The Diff view shows every changed
   line, folded or not.

What holds, since the agent that made the change is the one choosing what you do not read:

- **A fold is never hidden.** It is a row that says how many lines and why, and opens in one click.
- **Folded lines are not counted as read**, nor as to be read: the progress at the top leaves them
  out, and says how many there are.
- **What is said stays in view.** A fold is refused where a note or a comment is on its lines, and a
  note or comment written later lets the fold go.
- **A whole file is never folded.** That is what rules are for, and rules are yours.
- **Only changed lines.** A fold of lines that change again since is let go.

`configure_review` sets the view every page open on the review shows. It overrides your settings
and what the page showed. You can choose another view in the page, and yours stands until the agent
asks again.

## The skill

The tools say what they do. The skill says how to drive raven with them, and with the command where
there are no tools: hand over the link before waiting, what "nobody has answered yet" does and does
not mean, how to act on comments, what is yours alone to decide, how to share a review and take a
reader's comments in, and what to do when something is off.

It is one Markdown file in the [Agent Skills](https://agentskills.io) format, `skills/raven/SKILL.md`
in this repository, and it reaches an agent in two ways:

- **Over MCP.** `raven mcp` offers it through the
  [MCP Skills extension](https://github.com/modelcontextprotocol/ext-skills): a host that takes
  skills from servers lists it as `raven` and reads it when it is wanted. The file is built into the
  command, so a binary needs nothing beside it, and what a host is given is the file of the release
  it runs, word for word.
- **Installed.** For a host that does not take skills over MCP:

  ```sh
  npx skills add disintegrator/raven        # from GitHub
  npx skills add <checkout>                 # from a checkout
  ```

The skill serves an agent that has only the command as well, so it is worth installing where
`raven mcp` is not used at all.

## A wait that runs as a task

You may take an hour to answer. A tool call that hangs for an hour holds the agent's turn, and many
hosts give up on it long before. The
[MCP Tasks extension](https://modelcontextprotocol.io/extensions/tasks/overview) is the protocol's
way out: the server answers the call at once with a task, the host asks from then on how the task
stands, and brings the agent the result when there is one.

`wait_for_review` is answered that way whenever the call says that its host takes tasks. There is
nothing to set up on raven's side, and one server serves both kinds of host: a call that does not
say so waits, as the next section describes. With a host that takes tasks, a review goes like
this:

1. The agent calls `open_review` and gives you the link. That stays a plain call: a task gives an
   agent nothing until it is done, and the link must not wait.
2. The agent calls `wait_for_review`. The call returns at once and the agent's turn is free: it can
   go on with work that does not hang on your review, or stop. The page says "An agent is waiting
   for your answer" all the while.
3. You answer. The host asks once a second, has your answer with its next question, and gives it
   to the agent, starting the agent's turn when it was idle.

What else holds:

- **The wait has no end of its own.** It ends with your answer, when you or the agent stop it, or
  with the host. A call can still give it one with `timeout_seconds`: the task is then done,
  saying that nobody has answered yet.
- **Stopping it loses nothing.** The review stays open, and an answer you give later is kept for
  the next call.
- **Your comments count as sent when the host has them**: with its next question, a second or so
  after you press the button. A host that has stopped asking leaves your answer where it is safe:
  the page says that nobody took it, and the task hands it over when the host asks again.
- **A wait outlives its server.** A task's id carries the id of its review. When a host comes back
  to a task through a new `raven mcp` process (a session resumed after a restart), the wait is
  taken up again for as long as the review is open, and an answer you gave meanwhile is there at
  once.
- **It can be turned off.** `raven mcp --no-tasks` says nothing of tasks, and every host's call
  waits.

### In Claude Code

Claude Code takes tasks from version 2.1.304 (2.1.331 in VS Code and the desktop app), from a
server that speaks protocol revision 2026-07-28. It asks for that revision, and `raven mcp` speaks
it.

- **In a terminal session** nothing has to be set. The wait is listed under `/tasks`, with the
  address of the review; select it there and press `x` to stop it, or ask Claude to.
- **In a session that a program runs** (the Agent SDK, or `claude -p` with `--input-format
  stream-json`, which is how Paseo starts its agents), a call becomes a task only with
  `CLAUDE_AUTO_BACKGROUND_TASKS=1` in the session's environment. Without it Claude Code does not
  say that it takes a task for the call, and the call waits. A one-shot `claude -p "<prompt>"`
  never gets tasks.
- **Your answer reaches the agent as a notification** that a background task is done, not as the
  result of its call, and Claude Code marks every such notification as not a message from you. In
  the runs made here, agents that had been told to wait for your approval took the review's
  approval as that. An agent may also ask you to confirm it.
- **Quitting ends `raven mcp`**, and the page then says that nobody waits. `claude --resume`
  asks about the task again.
- **In a subagent**, the call waits for the answer.

When a wait does not become a task where it should: Claude Code can go up to seven days without
asking a server again that it once found on the older revision (`MCP_PROTOCOL_NEGOTIATION=auto`
has it ask), and `CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND=1` keeps the wait in the call.
[Its documentation](https://code.claude.com/docs/en/mcp) has the rest. What was tried with Claude
Code here, and what was not, is in decision 0013.

## How long a call waits

Where the host does not take tasks, the call itself waits: 50 seconds unless told otherwise. That
is short on purpose: the SDK's own client gives up on a call after 60 seconds unless its host says
otherwise, and several hosts keep that. A wait that ends says "nobody has answered yet: call
again", which every host can deal with; a call the host gives up on is an error.

Nothing is lost when a call ends, whatever ends it. The page stays open, and an answer you give
while nobody waits is kept for the next call, as it is for the next command.

Where a host lets a call run long, one call can wait for you instead of many:

```sh
claude mcp add raven -- raven mcp --wait 120       # calls wait two hours unless they say otherwise
```

Claude Code lets a tool call run for a long time (its limit is the `MCP_TOOL_TIMEOUT` setting), so
a long wait suits those of its sessions that get no tasks. An agent can also say how long in each
call (`timeout_seconds`, up to 12 hours). To a host that asks to hear of progress, a waiting call
says every quarter minute that it still waits, and where.

## What it shares with `raven review`

The server holds no review itself. It asks the background process that the command uses
(`docs/review-command.md`), and starts it when it is not running. So:

- a review opened by a tool is the page the command gives for that checkout, at the same address,
  published over your tailnet under the same setting;
- language servers stay loaded between reviews, whoever asked for them;
- your comments count as sent only when a call has them, or the host of a task;
- `raven background` lists the reviews agents opened along with the rest.

## What keeps the answer yours

The link carries the key of its page, and the agent is given it so that it can hand it to you. Both
tools tell the agent not to open the link and not to answer the review; a host that lets an agent
fetch addresses does not stop one that tries. That is as it is with `raven review`, whose link the
agent reads from the terminal.

## Not offered

The review, and explaining it, are offered. `describe_review` says what the review holds; beyond
that no tool reads a change or looks a name up through the language servers. Each tool a server offers costs room in every session of every agent, and those would need
the background process to answer the engine's calls, so that an agent's lookups share the servers
the pages use. Decision 0011 has the reasoning.
