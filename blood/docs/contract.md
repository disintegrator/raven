# The contract

The types are in `contract/*.blood`, and are the authority. `contract.example.json` has one of
everything, written by the code. Unknown keys are passed over; a missing one that may be missing is
left out, not `null`. The host (`host/`, `docs/host.md`) and the page (`web/`) speak it, and are built
together with it: nothing else has to be kept working when it changes.

## The change

`Change` says what changed, with no text. `FileContent` has one file's text on both sides and its rows.
A page opens the change and reads files as it needs them (`read_file`), which the host answers from the
snapshot it holds. `raven snapshot` prints both, for looking at and for tests.

Two names, for two questions:

- `review_id`: *whose marks and comments are these?* The repository and the branch, or the commit where
  there is no branch. The same after an edit, a commit, another base, and with or without what is not
  committed. Keep the review under it. Marks go by fingerprint, so they stay right.
- `snapshot_id`: *is this what you were looking at?* The two trees, and the files the reviewer chose to
  show or skip. Commands carry it, and the host
  refuses any but the one it has open (`stale_snapshot`).

A **unit** is what is marked and commented on: a changed declaration, or the rest of a file. Its `key` is
`path#name`, or `path#` for the rest. `%` and `#` in a path are escaped (`%25`, `%23`), so neither can pass
for the other. The second of a name in a file is `name~2`, by order: one put before it takes its key.

**Every changed row is in one unit**: the declaration whose lines hold it, `base` for a deleted row and
`head` for an added one, else the rest. Look at the declarations first, since the rest gives the whole file
as its lines. The rest comes first in `units`, and is missing when nothing outside declarations changed.
Only changed declarations are listed. A file always has at least one unit.

A `fingerprint` is what the unit holds at head: `head:` and a digest of a declaration's lines, doc comment
included. So it stays when something else is edited, when the base moves, and when it moves to another file.
That of the rest leaves blank lines out and has the file's mode. A deleted unit has `base:` and what it held.
Compare fingerprints, don't take them apart.

Rows are Git's own, with three lines around a change. `text` has no `+`, `-` or newline, but keeps a `\r`.
Whether a side ends in a newline is only in its whole text. `column` counts bytes of UTF-8 from 0; a
browser and a language server count UTF-16 units.

## The conversation

One JSON object a line, in and out. `Request` is `{id, command}`. Every request gets one `answer` or
`failed` with its `id`, in any order; an `event` comes unasked. `contract/protocol.blood` says what
each command does and answers.

- **Viewed.** `set_viewed` carries the fingerprint that was on screen; if the unit has another by now it
  is a `conflict`. The host keeps the fingerprint, and the text seen, so that "changed since you viewed
  it" can show the difference. On a new snapshot: the same key first, then the same fingerprint under
  another key if there is exactly one (a move), else nothing. Decision 0002.
- **Comments and questions.** Drafts until acknowledged. An edit names the `revision` it was made to.
- **Sending.** `prepare` stages and changes nothing; the person agrees and the text is sent; `ack` marks
  sent only what still has the revision that was staged. The same answer has the same ticket until then,
  also after a restart. Decision 0027.
- **Approving.** `prepare` with `approve` compares the checkout with what is open first: `stale_snapshot` if
  it differs, `failed` if it can't be compared. The text names the commit or tree that was reviewed.
- **Sent comments.** `reply_comments` takes `replies: [{id,body,resolved}]`. Replies appear in order under
  the comment. The batch is all or none. A repeated reply with the same body does not change the thread
  or its resolution. The reviewer can `resolve_comment {id,resolved}` to resolve or reopen without a reply.
  Neither action sends the comment again or changes approval.
- **A follow-up.** `ask`, on lines (`code`), on a note or on a summary (`note`); then `prepare` with `ask`,
  then `ack`. The agent answers with `reply`: many at once, all or none, one to each question. A note takes
  its next question once the last has its reply. `again` asks one more time what an agent lost. Decision 0026.
- **Where no conversation is at hand.** `send {ticket}` in place of `ack`: the answer waits in
  `Review.outgoing`. An agent's `take` gives it the oldest, and `took {ticket}` marks it sent. In between it
  can't be edited, only taken back (`withdraw`). An agent killed between the two loses nothing. An approval
  is compared with the checkout again before it is handed out; one that no longer holds stays, `stale`.
- **Lines of inquiry.** `put_inquiry` writes one whole: a title, a summary in Markdown, and stops in any file
  at head. The same title again replaces it, and keeps its id, its place, the ids of notes on the same lines,
  and the reviewer's notes on it. `add_note` is the reviewer's own. A note's lines follow the code they quote;
  where that is gone the note is `outdated` and keeps the quote. Notes ask nothing and are never sent.
  Decisions 0014, 0017, 0024.
- **Focus.** `fold` names runs of changed lines and why; `Review.focus.folds` has those that still hold. A fold
  goes when its lines change, or when something is said about them. `show_as` asks for a view, and `asked`
  goes up each time: show it when it does, whatever was chosen before. Decision 0016.
- **Who wrote it.** `author.by` is set by the host, from the process that was asked.
- **Since it was viewed.** `since_viewed` gives rows from what was on screen when the unit was marked to what is
  there. `base` counts within the text that was seen, `head` within the file.
- **What the page keeps.** `save_page` takes any JSON up to 256 KiB, such as the canvas, and `opened.page`
  brings it back. It is no part of the review: it raises no revision, and the last page to write wins.
- **Another base, a file shown.** `set_base` and `show_file` are kept with the review and answer `opened`: it is
  another snapshot.
- **Getting about.** `look_up` finds a name in the change at once, `look_everywhere` also in nearby unchanged files,
  `look_up_precisely` by a language server, later, under the same `id`. `go_to` moves the reviewer, and as an
  event it is an agent showing them something.
- **A checkout that moved on.** `change_stale` says once that the files are no longer what is open. Nothing
  changes until the next `open`.

Each side has a process of its own, and each process refuses what is the other's to say (`unavailable`):

| | |
| --- | --- |
| Only an agent's | `reply_comments`, `reply`, `take`, `took`, `put_inquiry`, `fold`, `show_as` |
| Either's | `open`, `go_to`, `remove_inquiries`, `order_inquiries`, and what only reads: `read_file`, `read_lines`, `look_up`, `look_everywhere`, `look_up_precisely`, `cancel`, `servers`, `render`, `draw`, `blame`, `history`, `commit`, `commit_file`, `bases`, `rules` |
| Only the reviewer's | Everything else. `allow_tools` lets code from the checkout run: ask first |

## Declarations

Read by brackets, words and line ends, not by running or type-checking the code. See [the engine](engine.md)
for the languages and the units they produce, including Blood, Rust, Python, SQL and Markdown.

- A declaration is whole lines, from the comment right above it to its end. A changed blank line next to a
  changed one goes with it.
- Go: functions, methods (`Tree.Walk`, pointer or not), and each type. A `const (…)` or `var (…)` is one,
  under its first name.
- TypeScript: functions with their overloads, classes, interfaces, types, enums, namespaces, variables, the
  default export (`default` if it has no name), and calls such as `test('adds', …)`. A class is one unit, and
  so is a `describe` with all that is in it.
- Imports, other statements and re-exports are the rest.

**When in doubt the file is one unit**, `path#`: any other language, brackets or quotes that don't match on
either side, a merge conflict, text that is not UTF-8, a file that became a link, or more than 2,000 changed
declarations. Broken code whose brackets still match may be cut in odd places, but no row is lost. A file
that turns from one to the other is viewed anew.

## Looking a name up

`look_up` goes by text, not types: something else of the same name is found too. It looks only
in **files of the change that have text**, on the side it was asked from, and in the same language family. So
a definition in a file that didn't change is not found.

Definitions come first: local to the declaration asked from, then at the top of a file, then members; each
from this file, its folder, and elsewhere. Uses follow in the same order. In Go and TypeScript, names in
strings and comments are left out. Where no lexer applies every whole word is a use. Parameters show as uses.
At most 500 places, and 300 bytes of a line. `look_everywhere` adds up to 400 nearby files and 16 MiB;
`look_up_precisely` asks a [language server](nav.md).

## Limits

| | At most | Beyond it |
| --- | --- | --- |
| One side of a file | 2 MiB | Listed as `too_large`, with a unit to mark |
| Text in a snapshot | 32 MiB | Files after that, by path, are `over_budget`, with a unit to mark |
| Changed and untracked working files | 512 MiB together | `open` is refused |
| Diff; list of files | 64 MiB; 8 MiB | `open` is refused |
| One Git process | 30 seconds, 120 to list or stage the working files | `open` is refused. There may be several |

**The 512 MiB** are what may be copied to the temporary folder, for `open` and each time the checkout is
compared with it. The sizes are added up before anything is copied, and the refusal names the largest file.
A refusal, and not a skipped file, since an edit nobody looked at must not pass for reviewed. Move the file
out, ignore it if it is untracked, or commit and compare two commits. It counts a file's length, also when
it is sparse. Ignored and deleted files, folders and links don't count. Files that differ from the index
do, so staging a large one with `git add` takes it off.

## What is safe, and what is not

The working files become a tree through a copy of the index and an object folder, both in a temporary
folder. Checked by `engine/git_tests.blood`:

- Nothing in `.git` is added, removed or rewritten. Git does update the time of an object it finds
  already there.
- Ignored files are left out. So are repositories inside this one that are not submodules.
- No hook, filesystem monitor, filter, textconv or external diff runs, from the checkout's settings or a
  submodule's. **So an edited file under Git LFS shows as it is on disk**, not as its pointer.
- The temporary folder goes, also when reading fails.
- No link is followed. A folder that became a link shows its files as deleted, whatever it leads to.
- Git stays in this program's process group and is stopped when it says or takes too much.
- Revisions reach Git as arguments, never through a shell, and never as options.

Not handled:

- Being killed, or a trap, leaves the temporary folder. It is only this user's to read, in `TMPDIR`.
- A file that cannot be read fails the snapshot. Files edited while it is taken may show at different moments,
  and one that grows after its size was taken is copied as it is by then, for up to 120 seconds.
- While the checkout can't be read, no `change_stale` is said: it isn't known. Too much to stage is the
  exception. It was within the limit at `open`, so it is said, and the next `open` names the file.
- Objects a partial clone lacks are not fetched: that is an error, not a skipped file.
- Changes inside a submodule show only once its commit moves.
- Git itself runs as you, and reads your own settings. This is not a sandbox.
