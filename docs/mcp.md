# raven for agents: the MCP server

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
| `wait_for_review` | Waits for your answer to an open review, and returns it |

They are two because a tool's result reaches the agent only when the tool ends: the link has to be
in your hands before anybody waits on it. A review goes like this:

1. The agent calls `open_review` for the checkout it worked in. It gets the link and a `review_id`,
   and gives you the link. On a machine with a browser, the page also opens there.
2. The agent calls `wait_for_review` with the `review_id`. While the call waits, the page says "An
   agent is waiting for your answer".
3. You review, and press **Answer**. The call returns your comments as Markdown (each with its file,
   its line and the code it is about), or that you approved with none.
4. When a call ends before you answer, its result says so, and the agent calls again.

`open_review` takes the folder (default: the one the host started the server in), and optionally
`base`, `head` and `title`, as `raven review` does. Asked again for the same checkout, it returns
the same page, with your marks and comments as you left them.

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

## How long a call waits

`wait_for_review` waits 50 seconds unless told otherwise. That is short on purpose: the SDK's own
client gives up on a call after 60 seconds unless its host says otherwise, and several hosts keep
that. A wait that ends says "nobody has answered yet: call again", which every host can deal with; a
call the host gives up on is an error.

Nothing is lost when a call ends, whatever ends it. The page stays open, and an answer you give
while nobody waits is kept for the next call, as it is for the next command.

Where a host lets a call run long, one call can wait for you instead of many:

```sh
claude mcp add raven -- raven mcp --wait 120       # calls wait two hours unless they say otherwise
```

Claude Code's command line lets a tool call run for a long time (its limit is the
`MCP_TOOL_TIMEOUT` setting), so a long wait suits it. An agent can also say how long in each call
(`timeout_seconds`, up to 12 hours). To a host that asks to hear of progress, a waiting call says
every quarter minute that it still waits.

## What it shares with `raven review`

The server holds no review itself. It asks the background process that the command uses
(`docs/review-command.md`), and starts it when it is not running. So:

- a review opened by a tool is the page the command gives for that checkout, at the same address,
  published over your tailnet under the same setting;
- language servers stay loaded between reviews, whoever asked for them;
- your comments count as sent only when a call has them;
- `raven background` lists the reviews agents opened along with the rest.

## What keeps the answer yours

The link carries the key of its page, and the agent is given it so that it can hand it to you. Both
tools tell the agent not to open the link and not to answer the review; a host that lets an agent
fetch addresses does not stop one that tries. That is as it is with `raven review`, whose link the
agent reads from the terminal.

## Not offered

Only the review is offered: no tool reads a change or looks a name up through the language
servers. Each tool a server offers costs room in every session of every agent, and those would need
the background process to answer the engine's calls, so that an agent's lookups share the servers
the pages use. Decision 0011 has the reasoning.
