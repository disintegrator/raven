# The records raven keeps

> This is the TypeScript reference. For the Blood program see the [current guide](../blood/docs/host.md).

raven writes six kinds of record. Each one says what it is and which version of that it is, so
that a later raven can read it, and an earlier raven refuses it in so many words instead of
misreading it.

| Record | `format` | Version | Where | Holds |
|---|---|---|---|---|
| Review log | `raven.review` | 1 | `<state>/<repository>/<review>.jsonl` | What a reviewer did: marks, comments, choices |
| Canvas | `raven.canvas` | 3 | `<state>/<repository>/<review>.canvas.json` | Where a reviewer is and went |
| Notes | `raven.notes` | 1 | `<state>/<repository>/<review>.notes.json` | What was written to explain the change |
| Focus | `raven.focus` | 1 | `<state>/<repository>/<review>.focus.json` | What an agent folded away, and the view it asked for |
| Threads | `raven.threads` | 1 | `<state>/<repository>/<review>.threads.jsonl` | The reviewer's follow-ups under notes, and an agent's replies |
| Snapshot | `raven.snapshot` | 1 | Inside a shared file (`docs/sharing.md`) | A whole review, to hand to somebody |

`<state>` is `$XDG_STATE_HOME/raven`, usually `~/.local/state/raven`. `<repository>` is the
repository's name and a hash of its git directory, so every worktree of a repository shares its
reviews. `<review>` is `pr-<number>` when the branch has a pull request, else `branch-<name>`: every
host names a review the same way, so a review begun in one is carried on in another.

The schemas are in `reference/packages/protocol/src/records.ts`. This page says what they are for.

## Versions

- **Every record carries `format` and `version`.** A reader checks both before anything else.
- **An older record is brought up to date when it is read**, and the file as it was is kept beside
  it. A review log from before logs had versions is version 0: it is rewritten as version 1 the
  first time it is read, and the original stays as `<review>.jsonl.v0.bak`.
- **A newer record is refused, and never written over.** The reader says: "This raven.canvas record
  is version 2, and this raven reads up to version 1. Update raven to open it." A page that could
  not read the canvas keeps its own canvas to itself rather than save over the one it could not read.
- **A snapshot travels with the script that draws it**, so a shared file opens the same way for as
  long as browsers run it, whatever raven its reader has, or none. The version matters when a file
  is read back by `raven import`.

To change a record: raise its version, teach the reader to bring the version before up to date, and
keep a test that reads a record of the old version.

## The review log: `raven.review`

One event a line, appended as they happen. The first line is the header:

```json
{"format":"raven.review","version":1}
{"t":"viewed","at":"2026-11-27T09:00:00.000Z","key":"app.go#Serve","fingerprint":"07b2baa4282232c0"}
{"t":"comment","at":"…","id":"…","anchor":{"path":"app.go","side":"new","line":41,"key":"app.go#Serve"},"body":"…","quote":"…","author":"Ada"}
```

| Event | Says |
|---|---|
| `viewed`, `unviewed` | A unit of the change was marked as read, with the fingerprint of what was read; or unmarked. A unit whose code changed since reads as "changed since you viewed it" |
| `comment` | A comment was written or reworded. `author` is who wrote it; `origin` is the snapshot it came with, when it came from somebody else |
| `comment.remove` | A comment was removed. It does not return with a shared file |
| `sent` | These comments were given to an agent or a command |
| `override` | A file is shown or skipped for this review only |
| `base` | The reviewer chose another base for this review |

The log is the whole truth about a review: reading it from the top gives the review as it stands.
Nothing about where the reviewer is looking is in it.

## The canvas: `raven.canvas`

Where the reviewer is and went: one document, written whole each time it changes.

```json
{
  "format": "raven.canvas", "version": 3,
  "mode": "outline",
  "place": "app.go",
  "focus": "t2",
  "roots": [
    { "path": "app.go", "width": 1, "unit": "app.go#Serve" },
    { "id": "/inquiry/q7", "panel": { "kind": "inquiry", "id": "q7", "title": "How renewal works" }, "width": 1 }
  ],
  "panes": [
    { "id": "t1", "root": "app.go", "from": "home", "width": 1, "target": { "kind": "symbol", "name": "decide", "path": "app.go", "line": 41, "side": "new" } },
    { "id": "t2", "root": "app.go", "from": "t1", "width": 1, "target": { "kind": "place", "path": "cert.go", "line": 188 } },
    { "id": "t3", "root": "/inquiry/q7", "from": "home", "width": 1, "target": { "kind": "place", "path": "renew.go", "line": 12 } }
  ]
}
```

- `roots` are the trees on the canvas, top to bottom, each by the panel it starts from (decision
  0018). A changed file's diff is `{ path, width, unit }`, and its id is its path. Any other panel is
  `{ id, panel, width }`: `panel` is a pane's target, and `id` begins with a slash, as no path in a
  repository does (a line of inquiry's is `/inquiry/<its id>`). `place` is the id of the tree the
  reviewer is in; `/`, with no roots, when they have closed every tree (decision 0023).
- `panes` are the side trips. `root` is the id of the tree a pane is in, and `from` the pane it hangs
  from (`home` for the root), so the panes of a tree form a tree: each branch is a line of inquiry. A pane is listed after the pane it hangs from, and the
  trips from one pane are listed in their order: the first carries that pane's line on, each later
  one is a fork. That is the order they were opened in, until a pane in the middle of a line is
  closed and what was opened from it takes its place.
- A pane's `target` is what it shows: a name looked up (`symbol`), lines of a file (`place`), the
  commits behind a declaration (`history`), one commit (`commit`), or the panel a line of inquiry
  opens with (`inquiry`, by the inquiry's `id`, with its `title` to name it by when it is gone).
  A `place` a walk opened also names the line of inquiry (`inquiry`) and the last line its stops
  are about (`end`): it shows all of their lines, and only their notes (decision 0020). Both are
  optional within version 3: a raven that does not know them shows the lines around the place.
- Version 2 added the `inquiry` pane; version 3, a tree that starts from a panel. An earlier canvas
  is read as it is, and saved as version 3; a raven that knows an earlier version only refuses a
  later canvas and never writes over it.

A page puts the canvas back when it opens and saves it a moment after it changes. One canvas is kept
for a review: with the same review open in two pages, the one that changed last is the one kept.

A canvas holds no code and no answers. It can be drawn again from the repository, or from a
snapshot, which carries the answers.

## The notes: `raven.notes`

What somebody wrote to explain the change: lines of inquiry, each a question, an answer, and the
places that show it. One document, written whole each time it changes.

```json
{
  "format": "raven.notes", "version": 1,
  "inquiries": [{
    "id": "3f9a12c0", "title": "How a certificate is renewed", "summary": "…", "numbered": true, "author": "An agent", "at": "…",
    "stops": [
      { "id": "a1b2c3d4", "path": "cert.go", "line": 188, "endLine": 201, "body": "…", "quote": "…" },
      { "id": "e5f6a7b8", "path": "cert.go", "body": "…", "author": "Ada" }
    ]
  }]
}
```

- A stop is about lines of a file as it stands (the new side of the diff), or about the file as a
  whole when it has no `line`. Any file of the repository, changed or not.
- `quote` is what the lines said when the note was written. When they no longer say that, the note
  is given out as `stale`: it is kept, and says that the code has changed since.
- `summary` is Markdown, and opens the line of inquiry in a panel of its own (decision 0017). An
  agent's always has one; a reviewer's own notes have none. Raw HTML in it is shown as text.
- `numbered` says the stops are steps to read in order: each note then shows its number beside it.
  Left out, the notes show none, as with a reviewer's own. It needs no new version: a reader that
  does not know it shows the notes as before.
- `author` on an inquiry is who began it; on a stop, who wrote that note when it was somebody else.
- Notes are apart from the review log on purpose. The log is what the reviewer did, and its
  comments are what an agent is sent. A note explains, and is never sent.

## The threads: `raven.threads`

The reviewer's follow-ups under notes and under a line of inquiry's summary, and an agent's replies
(decision 0026). One event a line, appended as they happen, after a header line:

```json
{"format":"raven.threads","version":1}
{"t":"thread","at":"…","id":"7c1e0a2b","on":{"inquiry":"3f9a12c0","stop":"a1b2c3d4"},"about":{"title":"How a certificate is renewed","path":"cert.go","line":188,"endLine":201,"note":"…","code":"…","author":"An agent"}}
{"t":"followup","at":"…","id":"d4e5f6a7","thread":"7c1e0a2b","body":"Why not renew on load?","author":"Ada"}
{"t":"asked","at":"…","ids":["d4e5f6a7"]}
{"t":"taken","at":"…","ids":["d4e5f6a7"],"by":"An agent"}
{"t":"reply","at":"…","to":"d4e5f6a7","body":"…","author":"An agent"}
```

- `thread` begins a thread under a note (`on.stop`), or under a line of inquiry's summary (no
  `stop`). `about` is the note as it read then, so the thread outlives it: when the note is taken
  out, or written anew elsewhere, the thread is given out as `gone`, about what it said.
- `followup` writes a follow-up, plain text; written again with the same `id` it is reworded, which
  holds only while no agent has it. `followup.remove` takes one away on the same terms.
- `asked` asks follow-ups, or asks again one an agent took and never replied to. `taken` says an
  agent has them. `reply` is an agent's reply, in Markdown, and holds only for a follow-up that was asked and has none.
- A follow-up is a `draft`, `asked`, `taken` or `answered`, worked out by reading the events in
  order. An event that does not hold where it falls is passed over, so two processes may append
  without harm. A line that cannot be read, such as one cut short, is skipped.
- Threads are apart from the notes on purpose: notes are written whole, by whoever explains; a
  thread is said in turns, by the reviewer and an agent, and never rewritten.

## The focus: `raven.focus`

What an agent did to focus the review (decision 0016): the runs of changed lines it folded away,
and the view it asked pages to show. One document, written whole each time it changes.

```json
{
  "format": "raven.focus", "version": 1,
  "folds": [
    { "id": "1df265aa", "path": "api/handlers.go", "side": "new", "line": 15, "why": "the rename of `getUser`, at a call", "quote": "\tu := loadUser(r)" }
  ],
  "author": "An agent", "at": "…",
  "view": { "shown": "focus", "at": "…" }
}
```

- A fold is lines of one side: the file as it stands (`new`, added lines) or as it was (`old`,
  removed lines). `quote` is what they said when folded; a fold whose lines no longer say that is
  given out as `stale`, and not applied.
- `folds` are replaced whole by each `focus_review`; `author` and `at` go with them. `view` is set
  apart, by `configure_review`, and `at` is how an open page tells a new request from an old one.
- A page applies a fold only while no note and no comment is on its lines. That is worked out when
  the page draws it, not kept: a note written later lets the fold go at once.

## The snapshot: `raven.snapshot`

A whole review in one document: what a shared file holds.

| Part | Holds |
|---|---|
| `id` | A name for this snapshot. A reader's comments are kept under it, and a comment taken in says it came with it |
| `made` | When, by whom (the name git signs their commits with), and with what |
| `title`, `pullRequest` | What the review is called |
| `change` | The change: its files, totals, base and head. The repository's folder is reduced to its name |
| `review` | What the author had viewed, and the comments, each signed |
| `canvas` | The canvas, as above |
| `captures` | What the review showed |

`captures` is how a snapshot stands in for a repository. The review's page draws everything by
asking its host a small set of questions (`reference/packages/protocol/src/methods.ts`). A snapshot holds the
answer to each question the page would ask to draw the review as it stood, under a name made from
the question:

```
file.get {"path":"app.go"}
nav.lookup {"from":{"line":41,"path":"app.go","side":"new"},"name":"decide"}
history.commit {"sha":"473cbed1…"}
```

Captured: the units of the change, the rules, both sides of every shown file with its line history,
and for each pane on the canvas what it showed. Code is captured with its syntax colours, and each
Mermaid diagram in a line of inquiry's summary or a pull request's description it carries as the
engine drew it (`diagram.draw {"source":"…"}`, decision 0019): a reader has no engine to do either. A page that shows a snapshot asks the same
questions and is given the same answers; a question that is not there was not part of the review,
and the page says so. Nothing is recorded while the reviewer works: the snapshot is made by asking
the engine, at that moment, for everything the page would ask for.

A reader's own doings in a shared file (comments, marks, the canvas as they left it, their name)
are not in the snapshot. They are kept in the reader's browser under `raven.share.<id>`, and go into
the snapshot of a copy only when the reader saves one.

## What a page keeps in mind

The review app (`reference/packages/ui/src/app`) keeps what it knows in four places:

| Part | Is | Kept |
|---|---|---|
| The address | The file open and the unit in focus, diff or whole, how the files are listed, what the change takes in, the sheet open, the line of inquiry walked, line history on or off | In the page's address (`routes/index.tsx`), so a reload or a link comes back to it: its fragment in a shared file, memory in Paseo's panel |
| Data | What the host gave: the change, its units, the review, the files read so far; what it says of itself (language servers, a waiting command) | TanStack Query, read again from the host when the reviewer does something, and what the host says of itself every few seconds |
| The canvas | Where the reviewer is and went: the trees open (a file's, or a line of inquiry's), the side trips from each | `features/canvas/store.ts`, saved with the review as `raven.canvas` |
| The rest | What a part shows for now: a composer, find, the map | Not kept |

Only the canvas is saved with the review. That is what makes a review look the same in every browser page
and in a shared file.

One choice about how a page shows things is remembered by the browser instead, for every review it
opens: whether the outline is open (`raven.outline` in its storage).
