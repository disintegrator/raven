# The contract

The types are in `contract/*.blood`, and are the authority. `contract.example.json` has one of
everything, written by the code. Unknown keys are passed over; a missing one that may be missing is
left out, not `null`. Nothing outside this folder speaks it yet, so it can still change.

## The change

`Change` says what changed, with no text. `FileContent` has one file's text on both sides and its rows.
A page opens the change and reads files as it needs them (`read_file`), which the host answers from the
snapshot it holds. `raven snapshot` prints both, for looking at and for tests.

Two names, for two questions:

- `review_id`: *whose marks and comments are these?* The checkout's path and what was asked for (base
  and head as they were typed). The same after an edit, a commit, or a branch that moved. Keep the review
  under it. Changing branch keeps it too: marks go by fingerprint, so they stay right, and comments on
  units that are gone are outdated.
- `snapshot_id`: *is this what you were looking at?* The two trees. Commands carry it, and the host
  refuses any but the one it has open (`stale_snapshot`).

A **unit** is what is marked and commented on. Its `key` is `path#name`, or `path#` for what no
declaration holds: for now, the whole file. `%` and `#` in a path are escaped (`%25`, `%23`), so neither
can pass for the other. Its `fingerprint` is what it holds at head, so a base that moves reopens nothing;
a deleted one is `base:` and what it held. Compare fingerprints, don't take them apart.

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
- **A follow-up.** `ask`, then `prepare` with `ask`, then `ack`. The agent answers with `reply`, and the
  page hears `review_changed`.
- **Getting about.** `look_up` finds a name, and `precise` says whether a language server answered. `go_to`
  moves the reviewer, and as an event it is an agent showing them something.

`open`, `read_file`, `look_up`, `go_to` and `reply` may be an agent's. The others are the reviewer's, and
the host must not offer them to an agent.

## Limits

2 MiB a side of a file (`too_large`), 32 MiB of text in a snapshot (`over_budget`, in path order), 64 MiB of
diff and 8 MiB of file list (refused as a whole). One Git process gets 30 seconds, or 120 to list or stage
the working files; there may be several. A skipped file is still listed, with a unit to mark.

## What is safe, and what is not

The working files become a tree through a copy of the index and an object folder, both in a temporary
folder. Checked by `engine/git_tests.blood`:

- Nothing in `.git` is added, removed or rewritten. Git does update the time of an object it finds
  already there.
- Ignored files are left out. So are repositories inside this one that are not submodules.
- No hook, filesystem monitor, filter, textconv or external diff runs, from the checkout's settings or a
  submodule's. **So an edited file under Git LFS shows as it is on disk**, not as its pointer.
- The temporary folder goes, also when reading fails.
- Revisions reach Git as arguments, never through a shell, and never as options.

Not handled:

- Being killed, or a trap, leaves the temporary folder. It is only this user's to read, in `TMPDIR`.
- A file that cannot be read fails the snapshot. Files edited while it is taken may show at different moments.
- Objects a partial clone lacks are not fetched: that is an error, not a skipped file.
- Changes inside a submodule show only once its commit moves.
- Git itself runs as you, and reads your own settings. This is not a sandbox.
- The base is `HEAD` unless named. Finding a branch's base or pull request is not here.
- Declarations are not read, so any edit to a file reopens all of it.
