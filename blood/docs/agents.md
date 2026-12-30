# Raven for agents

An agent asks the person for a review, waits for the answer, explains a change to them inside it, and answers
their questions. Two doors lead there: `raven mcp`, for any host that speaks the Model Context Protocol, and
`raven host`, for a program that shows the review in a window of its own, such as Pi Roam. In a shell,
`raven review` and `raven reply` do the first and the last of it (`docs/cli.md`).

Whichever it is, the agent has its own side of the review and no other. It can't mark, comment, approve, allow
a repository's tools or see a draft, and it is given only what the reviewer sent. That holds in the host
(`docs/host.md`, "Two processes"), not in the words of a tool. It isn't a sandbox: an agent with a shell and
your files can do what you can.

## The MCP server

```sh
claude mcp add --scope user raven -- raven mcp
```

```json
{ "mcpServers": { "raven": { "command": "raven", "args": ["mcp"] } } }
```

| `raven mcp` | |
| --- | --- |
| `--repo DIR` | The checkout a tool means when it names none. Default: where the host started it |
| `--state DIR` | Where reviews are kept |
| `--wait MINUTES` | How long `wait_for_review` waits when a call doesn't say. Default: 50 seconds, since many hosts give up on a call after a minute |
| `--no-tasks` | Never answer with a task |

| Tool | Does |
| --- | --- |
| `open_review` | Opens the page of a checkout, or finds the one that is open, and gives its link and `review_id` |
| `wait_for_review` | Waits for the answer: comments, approval, or questions |
| `reply_to_followups` | Writes replies under the questions, all or none, and brings those asked meanwhile |
| `describe_review` | The files, their changed declarations, the lines that can be folded, and what is written already |
| `add_inquiry`, `remove_inquiry`, `order_inquiries` | Explanations for the person to walk |
| `check_diagram` | Whether a Mermaid diagram draws: flowchart, sequence, state, class, entity-relationship or pie |
| `focus_review`, `configure_review` | What is folded away and why, and the view that opens |

It speaks the 2025-06-18, 2025-11-25 and 2026-07-28 revisions. Each result is said twice, as text and as a record with
a declared shape. What can't be done is a result marked as an error, in a sentence.

**How it reaches the page.** `open_review` asks the background process for the page, which outlives the server.
From then on the two meet only in the review's store. The server asks it about once a second (`take`) while
somebody waits, which is also what makes the page say so. An answer sent while nobody waits stays there for
the next that asks, also in another process. It counts as sent when it was written to the agent's host
(`took`), not before; if the host goes away in between, the next wait gets it again. An approval of files that
have changed since is kept back.

**A wait as a task.** To a host that declares `io.modelcontextprotocol/tasks` on a call, `wait_for_review` is a
task: the call returns at once and the host asks how it stands, about once a second. The answer stays the
reviewer's until the host asks. There, `add_inquiry` and `reply_to_followups` are the next wait as well. A task's
id begins with its review's, so a server that was started again takes the wait up.

**The link.** The agent is told to hand it over before it waits. A host of the 2026-07-28 revision that can show a link
(a URL elicitation) is asked to, once for each review. On the 2025 revisions the agent alone hands it over.

**The skill.** `skills/raven/SKILL.md`, at the root of the repository, is built into the program and offered through
the Skills extension and as the resource `skill://raven/SKILL.md`. Its front matter is one `name: words` a
line, nothing nested: the server turns it into JSON line by line.

## Inside another program

Such a program starts `raven host` with the checkout as its working directory and nothing else. The first line
decides how the two talk: one with a `method` begins this protocol, any other the direct lines of `docs/host.md`.
Nothing is written before that line.

- Start it as the leader of a **process group**, and end the group when done, after a normal exit too. Its
  language servers stay in that group.
- One JSON object a line. `{"id":1,"method":"open","input":{…}}` is answered `{"id":1,"result":…}` or
  `{"id":1,"error":"a sentence"}`. Ids are whole numbers from 1. A line whose id can't be read is passed over.
- **Nothing is said unasked.** The page asks what happened, and that answer is held until something did, or 20
  seconds. A second question from the same page ends the one before it.
- A request is at most 1 MiB, an answer 64 MiB. Close its input to end it.

| Method | Input | Result |
| --- | --- | --- |
| `hello` | `{}` | `{version:1}` |
| `frame` | `{}` | `{html}`: the page |
| `open` | `{scope?:'all'\|'committed'}` | `{id,key,title,baseRef,head,worktree,total,baseNote?}`. `key` stays as long as nothing in the change does otherwise. With `page`, the page's name, also `messages` |
| `rpc` | `{method,input}` | For the page, below |
| `prepare` | `{decision:'commented'\|'approved'\|'asked',changeSetId,ids?}` | `{ticket,text}`: shows what would be sent, and changes nothing |
| `ack` | `{ticket}` | `{delivered:true,closed:false,review}` |
| `describe` | `{}` | As `describe_review` |
| `inquiry` | `{title,summary,numbered?,stops:[{path,line?,endLine?,body}]}` | The line of inquiry |
| `remove`, `order` | `{ids}` | `[{id,title}]`: those there are now |
| `focus` | `{folds:[{path,side:'new'\|'old',line,endLine?,why}]}` | The folds |
| `view` | `{shown:'focus'\|'diff'\|'file'}` | `{shown}` |
| `reply` | `{replies:[{id,body}]}` | `{replied}` |
| `diagram` | `{source}` | `{drawn,kind?,width?,height?,error?}` |

`describe` and those after it may be an agent's tools. **`open` with a page, `rpc`, `prepare` and `ack` are the
reviewer's**: give an agent no way to them. In the program they are two hosts over one store, so an agent's call
moves nothing the reviewer has on screen.

`rpc` takes four methods:

- `raven.command` `{page,request}`: one request of `docs/contract.md`, answered `{messages:[…]}`.
- `review.setBase`: the same. The answer also has `key`, which tells the program that the page shows another change.
- `raven.events` `{page}`: what happened since, `{messages:[…]}`.
- `lsp.trust` `{changeSetId,allowed}`: whether the repository's own tools may run. **Ask the person first.** The page
  can't do it, open, stage, acknowledge or send by `raven.command`: those are refused there.

**An answer.** `prepare`, show the person the text, send it as them if they agree, and `ack` once the conversation has
it for good. The same answer has the same ticket until then, also after a restart, so it can be the key that
keeps it from being sent twice. An approval has a ticket of its own each time it is given anew.

### The page in its frame

Serve `html` as it is, in a frame with `sandbox="allow-scripts allow-forms"` and no `allow-same-origin`. It loads
nothing and may call nothing. **Every policy that applies to it must allow `script-src 'unsafe-inline'
'wasm-unsafe-eval'`**: the page is WebAssembly. `'wasm-unsafe-eval'` lets it compile that and no string of
JavaScript. Without it the page says so and stops.

1. The page posts `{kind:'raven.ready',version:1}` to its parent.
2. The parent checks the source and the origin `"null"`, and answers once with
   `{kind:'raven.connect',version:1,theme?}` and one `MessagePort`.
3. The page asks `{id,method,input}` through it. Pass on `open`, `rpc` and `prepare`, and nothing else. `prepare`
   is the whole answer: ask, send, `ack`, and give the page what `ack` gave. An `error` leaves everything as it was.

`theme`, and later `{kind:'raven.theme',theme}` through the port, say how the page looks:

| Field | Value |
| --- | --- |
| `dark` | Needed |
| `surface0`, `surface1`, `surface2`, `border`, `foreground`, `foregroundMuted`, `accent`, `accentForeground`, `statusSuccess`, `statusWarning`, `statusDanger` | Colours, all needed |
| `fontUi`, `fontMono`; `shadow` | Font stacks; a `box-shadow` |
| `uiFontSize`, `smallFontSize`, `codeFontSize` | Pixels, 4 to 96 |
| `codeLineHeight`, `controlHeight`, `smallControlHeight` | 4 to 160 |
| `controlRadius`, `panelRadius`, `controlGap`, `controlPadding`, `contentGap` | 0 to 96 |

Each time it is the whole theme. One wrong value, a `var()`, a `url()` or a word such as `inherit`, and all of it is
passed over. `{kind:'raven.font',family,weight,bytes}` gives a font's file, two at most, 256 KiB each.

### Pi Roam

Regolith's Raven plugin speaks this protocol as it is. Its frame's policy allows inline scripts but not
WebAssembly, so its pane needs [`agent/regolith-csp.patch`](../agent/regolith-csp.patch), one word in `frame.ts` and its test.
From a checkout of Regolith: `git apply …/blood/agent/regolith-csp.patch`. Until then the pane shows the sentence
that says so; the agent's tools work without it. The older page runs under the new policy too.

`tools/panetest/` runs the built page under the policy in that patch, and under the one before it, with a stand-in for the
plugin. `scripts/regolith.sh` runs the plugin itself in a Pi Roam made for the test, from a copy of a checkout you name:
an agent's script explains a change, and a comment goes from the pane to the conversation once it is confirmed.

## What is not here

- Sharing from inside another program's window: its frame can't save files. Use `raven share`.
- A review of a pull request's address. Check it out first.
- Asking a host of the 2025 revisions to show the link.
- Telling a host that a task changed, or an agent that isn't waiting that it was asked something.
- Tried with the official SDK's client, and with Pi Roam's test server and a scripted model. Not with Claude Code,
  another host, or a model that decides what to call.

## Where it is, and the tests

`host/serve.blood` (the loop), `host/pi*.blood` (the protocol, and the agent's calls both doors share),
`app/agent_*.blood` (MCP), `web/browser/pi.js` (the page's side).

From the repository root, against a build with an embedded page:

```sh
./scripts/tool.sh agenttest       # Pi protocol: lines, staging, restarts, events, refusals
./scripts/tool.sh agenttest mcp   # native MCP client: tools, waits, tasks, restarts
./scripts/tool.sh panetest        # Chrome: frame transport, both policies and an end-to-end MCP review
```

The suites use temporary repositories and homes. `RAVEN_BIN` names another binary by absolute path,
`RAVEN_TEST_CHROME` another Chrome, `RAVEN_TEST_SHOTS` a folder for pictures.

**Optional external test:** `REGOLITH=/path/to/regolith ./scripts/regolith.sh` runs Regolith's own
Node tests, not Raven's native suite. It requires a trusted checkout with its dependencies already
installed, its supported Node version on PATH, and Chrome. It patches a disposable copy with the
policy change and a scripted review case. It neither installs dependencies nor edits a live plugin.
