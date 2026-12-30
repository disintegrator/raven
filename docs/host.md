# Hosting a review: `raven host`

> This is the TypeScript reference. For the Blood program see the [current guide](../blood/docs/agents.md).

`raven host` serves the review of one checkout to a program that shows it in a window of its own,
and hands your answer to a conversation there. Pi Roam's Raven pane runs it. This page is for
whoever writes such a program; decision 0027 says why it is as it is.

It opens no port or socket and no browser, publishes nothing, and starts no background process: it
has nothing to do with the one `raven review` and `raven mcp` use (`docs/review-command.md`). The
review itself is the same one: it is kept in the same files, under the same name.

## Running it

- Start `raven host` with the checkout as its working directory. That folder is the review, for as
  long as the program runs, against the base `raven review` would take. A request cannot name another.
- Start it as the leader of a **process group**, and end the group when you are done with it. Its
  language servers stay in that group, so ending the group ends them also when the program was
  killed or crashed. **End it after a normal exit too**: raven stops the processes it started itself,
  and what those started in turn (a launcher's real server) hears its input end. One that is deaf to
  that is left for the group's end; raven signals no process it only knows by an id it looked up.
- To stop it, close its standard input, or send SIGTERM, SIGINT or SIGHUP. When the input closes,
  requests under way have half a second to be answered. Then the language servers are stopped. All
  of it takes at most about six seconds, and usually well under two. It exits with 0.

## Messages

One JSON object a line, UTF-8, on standard input and output. Every request has one answer, in any
order: some take long (`rpc` of `nav.precise` holds its answer for up to 25 seconds).

```json
{"id":1,"method":"open","input":{"scope":"all"}}
{"id":1,"result":{…}}
{"id":2,"error":"There are no comments to send."}
```

- `id` is a positive integer, the caller's to choose. `input` is an object; left out, it is empty.
- `error` is a sentence a person or an agent can read.
- Nothing is said unasked, and nothing else is on standard output. A line whose `id` cannot be read
  is passed over; standard error says so.
- A request line is at most 1 MiB, an answer at most 64 MiB (a file's text with its colours, or a
  shared file, can be many megabytes), and 64 requests are worked on at once. Past a limit, the
  answer is an error.

| Method | Input | Result |
|---|---|---|
| `hello` | `{}` | `{version:1}` |
| `frame` | `{}` | `{html}`: the page, for a frame (below) |
| `open` | `{scope?:'all'\|'committed'}` | The change, with its `title` and `pullRequest` |
| `rpc` | `{method,input}` | A method of `reference/packages/protocol/src/methods.ts`, all but `changeset.open`. A `dir` in its input is always this review's |
| `share` | `{changeSetId}` | `{name,html}`: the review as one file (`docs/sharing.md`) |
| `prepare` | `{decision:'commented'\|'approved'\|'asked',changeSetId,ids?}` | `{ticket,text}` (below) |
| `ack` | `{ticket}` | `{delivered:true,closed:false,sent?}`, or for follow-ups `{delivered:true,asked}` |
| `describe` | `{}` | What the review holds, as `describe_review` says it |
| `inquiry` | `{title,summary,numbered?,stops:[{path,line?,endLine?,body}]}` | The line of inquiry as written |
| `remove`, `order` | `{ids}` | The lines of inquiry there are now, in order |
| `focus` | `{folds:[{path,side,line,endLine?,why}]}` | The folds |
| `view` | `{shown:'focus'\|'diff'\|'file'}` | `{shown}` |
| `reply` | `{replies:[{id,body}]}` | `{replied}`: how many. Takes no other follow-ups |
| `diagram` | `{source}` | `{drawn,kind?,width?,height?,error?}` |

`describe` and those after it are what an agent may be given as tools. **`prepare`, `ack`, `rpc` and
`open` are the reviewer's**, and an agent must have no way to them: `rpc` reads comments that were not
sent and can allow a repository's own tools to run (`lsp.trust`). Ask the person before passing on an
`lsp.trust` that allows them.

## The answer

An answer is given in two steps, so that nothing counts as sent that was not:

1. `prepare` stages it: `text` is what to put in the conversation. The review is not changed.
   `commented` is the comments not sent yet, `approved` is refused while there are any, and `asked`
   is the follow-ups no agent has yet, or with `ids` those, asked again.
2. Show the person the text, and put it in the conversation if they agree. If they do not, do nothing.
3. Once the conversation has it for good, `ack` the ticket. Only now are those comments sent, and
   those follow-ups an agent's to reply to.

The same answer staged again before its `ack` has the same ticket and text, so a message sent under
the ticket (as its idempotency key, say) is never sent twice. For comments and follow-ups that holds
also when the program ended between sending and `ack`: started again, `prepare` the answer again,
which gives the ticket it had, then `ack`. An approval leaves nothing in the review to know it by, so
its ticket is good for one run of the program. An answer given again on purpose (another approval, a
follow-up asked again) has a ticket of its own. `ack` may be repeated: it answers the same. A comment or follow-up reworded between the two steps stays unsent, as it now reads. At most
32 tickets are kept, the oldest going first, and none outlives the program: an `ack` of one that is
not there is refused, and the comments stay as they were.

## The page in a frame

`frame` gives the review app as one HTML page with no address, key or folder in it. Serve it as you
got it, in a sandboxed frame with no origin of its own:

```
sandbox allow-scripts allow-forms
```

`allow-forms` is needed for the comment form to work at all; the page's own content policy lets no
form be posted, and no request be made. A policy you add must let inline scripts and styles run, and
`data:` images and fonts load. Never add `allow-same-origin`.

1. When it is ready, the page posts `{kind:'raven.ready',version:1}` to its parent.
2. The parent checks that the message came from that frame, with the origin `"null"`, and answers
   once with `{kind:'raven.connect',version:1}`, transferring one `MessagePort`. With `share:true` in
   it the page offers Share, which also needs `allow-downloads`.
3. From then on the page asks through the port: `{id,method,input}`, answered by `{id,result}` or
   `{id,error}`. The methods are `open`, `rpc`, `prepare` and, where offered, `share`. Pass on no other.

`prepare` from the page means the whole answer: ask the person, send, `ack`, and answer the page with
what `ack` gave. An `error` (they said no) is shown to them as it is, and the page stays as it was.

### How it looks

Left alone, the page follows the system's light or dark. A host can say how it looks instead, so that
the review looks like the rest of its page. All of this is between the two pages: `raven host` hears
nothing of it, and a page of a raven that knows none of it goes on as it was.

- **The theme** goes with the port, as `theme` in `raven.connect`, and again through the port whenever
  it changes: `{kind:'raven.theme',theme}`, with no `id` and no answer. It is the whole theme each time;
  what one leaves out is raven's own. Nothing is loaded again for it, and a comment being written stays.

  | Field | Value |
  |---|---|
  | `dark` | Whether it is dark. It decides the colours of the code, and of the scrollbars |
  | `surface0`, `surface1`, `surface2`, `border`, `foreground`, `foregroundMuted`, `accent`, `accentForeground`, `statusSuccess`, `statusWarning`, `statusDanger` | Colours, all of them needed |
  | `fontUi`, `fontMono` | Font stacks |
  | `uiFontSize`, `smallFontSize`, `codeFontSize` | 4 to 96 |
  | `codeLineHeight`, `controlHeight`, `smallControlHeight` | 4 to 160 |
  | `controlRadius`, `panelRadius`, `controlGap`, `controlPadding`, `contentGap` | 0 to 96 |
  | `shadow` | The shadow of what lies over the page, as `box-shadow` takes it |

  Lengths are numbers of CSS pixels. Colours, stacks and the shadow are CSS values as the browser works
  them out: a `var()`, a `url()` or a word that means another element's value (`inherit`,
  `currentcolor`) is refused. A theme with one wrong value is passed over whole, and the one before it
  stays; so is a first one, and the page then follows the system.
- **Its fonts** the frame cannot see, only those the machine has. A host can give the files of two
  through the port, once each: `{kind:'raven.font',family,weight,bytes}`, with `family` the name its
  stacks use, `weight` as `@font-face` has it (`"400"`, or `"200 800"` for a variable font) and `bytes`
  an `ArrayBuffer` of at most 256 KiB. They may come at any time after the port; until then, and for a
  file that is no font, the next in the stack shows.

## Limits

- A review stays the one of the branch that was checked out when it was first asked for. After
  changing branch in the checkout, start the program again. On a detached head, all of the work and
  committed work only (`open`'s `scope`) are two reviews, each named after its commit: one `reply` can
  answer follow-ups of one of them.
- Comments are read from their file once. Those written meanwhile in another page of the same review
  (`raven review` in a browser) show when the program is started again. Lines of inquiry, folds and
  follow-ups are read each time. A comment is compared with its file before it counts as sent, so one
  changed elsewhere stays unsent; only a change written in the very instant of the mark is missed.
