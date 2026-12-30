# The review page in Blood

Blood compiled to Wasm holds the page's state, decides what everything does, lays the page out and draws
the header, the files, the lookups and every control around the text. The text itself (code, comments,
what is about to be sent) is ordinary elements, so it wraps, can be selected and searched. It talks to
`raven host` in the contract's own types, compiled in from `../contract`.

[`../README.md`](../README.md) says what it needs and how to build and open it. `serve.ts` also takes
`--port N`.

## Answer as an agent

Give a second host the same folder, base, head and state as the page. The question's id is in what `open`
answers, once the question was sent:

```sh
blood/out/raven host --agent --repo . <<'X'
{"id":1,"command":{"type":"open"}}
{"id":2,"command":{"type":"reply","question":"ID","body":"Because …"}}
X
```

## Sending

The page never delivers anything. **Prepare** shows the exact text; after it was copied or saved, **I
delivered it** acknowledges the ticket and the comments show as sent. A program that can deliver it should
do that between the two and take over the last step.

## Working on it

From the repository's root, with `BLOOD_SRC` set. `./blood/check.sh --web` runs all of it, on a host it builds first.

```sh
bun blood/web/build.ts --check                        # types, the state's tests, lint, then the build
bun test ./blood/web/test/page.ts --timeout 15000             # the page in Chrome, on the real out/raven
RAVEN_TEST_SHOTS=/some/folder bun test ./blood/web/test/page.ts --timeout 15000    # and pictures of it
```

`RAVEN_TEST_CHROME` names another Chrome than `/usr/bin/google-chrome`.

| | |
| --- | --- |
| `app/model.blood` | What the page knows, the messages (`Msg`), rows and anchors |
| `app/update.blood` | What each message, answer and event does. Pure; requests collect in `out` |
| `app/pane.blood` | What the text pane shows, as blocks. Their buttons carry the `Msg` they send |
| `app/view.blood` | The rest of the page, drawn |
| `app/page.blood` | What the browser calls |
| `browser/page.js` | Blocks to elements, keys and clicks to messages. No decisions, and no markup from text |
| `browser/measured.blood` | Label widths as this browser draws them |
| `build.ts` | Stages a workspace of its own in `dist/stage`, builds, and makes one HTML file |

The build copies Blood's UI and preview host and changes the copies in a few places, each checked: another
version of Blood stops it with the line that isn't there. `../workspace.blood` doesn't list `raven.web`,
because its dependencies are only in that staged workspace.

A draft remembers the snapshot its lines were chosen in. In another one, and whenever a comment is reworded, it
is saved only if those lines still read as it quotes them: the host quotes afresh on every save, so numbers alone
would move the words to other code. Otherwise it stays, with its words and its quote, until the reviewer puts it
on lines they choose.

## The frame

`dist/page.html` is one file that loads nothing. It is made for an `iframe` with
`sandbox="allow-scripts"`; `allow-downloads` lets **Save as a file** work, `allow-modals` the warning about
unsaved words. Every `script-src` policy that applies to the page must permit `'wasm-unsafe-eval'`.
That includes the parent's policy for a `srcdoc` frame. The local launcher serves the frame at its own
URL with a separate policy. The page needs no `'unsafe-eval'` and no network.

1. The page posts `{ raven: 1, ready: true }` to its parent.
2. The parent answers once with `{ raven: 1, base?, head? }` and one `MessagePort`.
3. On the port, each string is one line: requests out, the host's messages in. `{ closed: "why" }` in says
   that the host is gone; what was being written stays on the page to be copied.

Focus the frame, or it hears no keys until it is clicked.

`serve.ts` is such a parent, for one person on one machine: it listens on 127.0.0.1 only, under a random
path; refuses another `Host`, and a socket from another `Origin`; allows only the reviewer's commands (not
`reply`), at most 1 MiB each; compares only what it was started with; and runs only `../out/raven`. One
page at a time: a new one ends the last one's host.

## Not here

- Colours for code, Markdown or diagrams in replies, notes and lines of inquiry, history, find in a file.
  The browser's own find works on the file that is open.
- What a changed unit read when it was viewed: the contract has no command for it.
- Lookups are by name and in changed files only, as the host answers them.
- The 200 files nearest the one on show are listed; the filter finds the others.
- What is being written is lost on a reload. The browser asks first, where the frame may.
- Labels are drawn on a canvas. Screen readers and the keyboard get real buttons over them, but no
  structure beyond that. Not tried with a screen reader, with WebGPU, or in Firefox and Safari.
- Not tried inside Pi Roam.
