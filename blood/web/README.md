# The review page in Blood

Blood compiled to Wasm holds the page's state, decides what everything does, lays the page out, and draws the
header, the files, the lane in view and the controls under the code. The panels of the canvas (code, what is
said of it, explanations, lookups, history) are ordinary elements at the places Blood gives them, so their text
wraps, can be selected and is read by a screen reader. It talks to `raven host` in the contract's own types,
compiled in from `../contract`, and gives no answer of its own: what isn't in the contract isn't here.

[`../README.md`](../README.md) says what it needs and how to build and open it. `serve.ts` is the launcher for
working on it; `raven review` and `raven serve` are for using it. It takes `--port N` too.

## What is where

- **The canvas** is made of panels, in trees (decisions 0005, 0018, 0022, 0023). A file or a line of inquiry
  starts one; a name, a place, a history or a commit opened from a panel hangs from it. The first goes on along
  the lane, each later one starts a lane below. **M** shows them all. It is kept with the review.
- **A file** shows its changes, those less what an agent folded, or every line. What is left out can be opened.
- **Looking something up** answers at once by text, and again from a language server when one can.
- **A line of inquiry** opens with its panel, then its stops along one lane. Follow-ups go under a note or the
  summary, one at a time, and an agent's reply comes back there.
- **Rules, bases, language servers, share** are sheets over the canvas.

Press `?` in the page for its keys.

## Sending

Before sending, the reviewer sees the text and confirms it. How it reaches the agent depends on what
opened the page:

- With `raven review`, `raven mcp` and `serve.ts`, the answer waits in the review until a command or an agent
  takes it. Until then it can be taken back, and what is in it can't be changed.
- Inside another program that sends itself (`link.answer`), that program shows the text and asks.
- By hand, always: copy it or save it, then say that you delivered it.

An approval can't be prepared while the files are known to have changed, and one prepared before they did is
marked old and can't be sent.

A draft remembers the snapshot its lines were chosen in. In another one, and whenever a comment is reworded, it
is saved only if those lines still read as it quotes them: the host quotes afresh on every save, so numbers alone
would move the words to other code. Otherwise it stays, with its words and its quote, until the reviewer puts it
on lines they choose.

## Working on it

From the repository's root, with `BLOOD_SRC` set. `./blood/check.sh --web` runs all of it, on a host it builds first.

```sh
bun blood/web/build.ts --check                              # types, the state's tests, lint, then the build
for part in page canvas guide names; do bun test ./blood/web/test/$part.ts --timeout 15000; done
```

The tests drive Chrome on the real host. `RAVEN_BIN` and `RAVEN_PAGE` name another program and page,
`RAVEN_TEST_CHROME` another Chrome than `/usr/bin/google-chrome`, `RAVEN_TEST_SHOTS` a folder for pictures, and
`RAVEN_WEB_DIST` another folder to build in.

| | |
| --- | --- |
| `app/model.blood` | What the page knows, the messages (`Msg`), units and anchors |
| `app/update.blood` | What each message, answer and event does. Pure; requests collect in `out` |
| `app/canvas.blood` | Trees of panels, where they lie, and where the view goes |
| `app/code.blood` | A file's rows: what is left out, folds, some lines of it, the stops of a walk |
| `app/pane.blood`, `said`, `trips`, `sheets` | What each panel and sheet shows, as blocks. Their buttons carry the `Msg` they send |
| `app/view.blood`, `outline` | The rest of the page, drawn |
| `app/page.blood` | What the browser calls |
| `app/offline*.blood` | The host of a shared file, in the page ([`../docs/sharing.md`](../docs/sharing.md)) |
| `browser/page.js`, `plane`, `blocks` | Blocks to elements, scrolling, keys and clicks. No decisions, and no markup from text |
| `browser/offline.js`, `live`, `dev`, `pi` | The ways to a host, below |
| `browser/measured.blood` | Label widths as this browser draws them |
| `build.ts` | Stages a workspace of its own in `dist/stage`, builds, and makes one HTML file |

A panel says what it is drawn from (`needs` in `update.blood`), as commands of the contract. Their answers are
kept by what was asked, so a panel is drawn from what is there and again when more comes, and a shared file can
answer the same questions.

The build copies Blood's UI and preview host and changes the copies in a few places, each checked: another
version of Blood stops it with the line that isn't there. `../workspace.blood` doesn't list `raven.web`,
because its dependencies are only in that staged workspace. The page carries Blood's licences.

## A way to a host

`dist/page.html` is one file that loads nothing, and says so in its own content policy. It is made for a frame
with `sandbox="allow-scripts"`, and opens from a disk too. Wasm needs `'wasm-unsafe-eval'` in the `script-src`
of the page's policy and of the frame around it, if that has one. It needs no `'unsafe-eval'` and no network.
What a server has to tell it goes in place of `<!--raven:data-->`, as
`<script type="application/json" id="raven-data">` with every `<` written `\u003c`.

Each way is a module in `browser/`, asked in the order `offline`, `live`, `dev`, `pi`:

```js
export const name = 'live';
export function here() {}              // whether the page was opened this way
export async function connect(page) {} // a link, or throws a sentence to show
```

`page` is for the way to call: `line(text)` for each message of the host's, `closed(why, { again })` when it is
gone, `look({ dark, vars })` when the program around it looks otherwise, and `wasm()` for this module. What was
being written stays on the page when the host goes.

The link has `send(line)` for each request; `settings` (`base`, `head`, `title`, `look`, `who`, and what can be
done: `queue`, `downloads`, `modals`); and `answer({ decision, snapshot_id, ids })` only where the program around
the page shows, asks, sends and acknowledges by itself.

`serve.ts` listens on 127.0.0.1 only, under a random path; refuses another `Host`, and a socket from another
`Origin`; passes on no command of an agent's, and at most 1 MiB each; and compares only what it was started with.
One page at a time: a new one ends the last one's host.

## Not here

- Colours in a line's history and in "since viewed".
- The files are listed 200 at a time, around the one on show; the filter finds the others.
- What is being written is lost on a reload. The browser asks first, where the frame lets it.
- The header, the files and the bar under the code are drawn on a canvas, with real buttons over them for the
  keyboard and screen readers. Not tried with a screen reader, with WebGPU, or in Firefox and Safari.
