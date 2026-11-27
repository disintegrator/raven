# 0009 Sharing a review as one file, and versioned records

Status: built on branch `share`, 2026-11-27. Not merged: waiting to be tried.

## Question

A review lived in two places that nobody else could reach: a log of marks and comments in raven's
state folder, and the page's memory of where the reviewer was and went, which a reload lost. How is
a review handed to somebody, with the state of the diff, the comments and the lines of inquiry? And
what are the records of a review, so that they can be read again by a later raven?

## Decision

1. **Three records, each with a format and a version** (`docs/records.md`): the review log
   (`raven.review`), the canvas (`raven.canvas`) and the snapshot (`raven.snapshot`). An older
   record is brought up to date when read, with the original kept beside it. A newer one is refused
   in a sentence and never written over.
2. **Where the reviewer was moves out of the log into the canvas.** The log says what the reviewer
   did; the canvas says where they are and went: the files open, every side trip, and the tree they
   form. It is kept with the review, so a reload, another host and a shared file all show the same
   lines of inquiry. Logs from before are migrated the first time they are read: their last place
   becomes a canvas, and the log as it was stays as `.v0.bak`.
3. **The page's state has four named parts**: what the host gave, the canvas, how this page shows
   it, and what the host says about itself. Only the canvas is saved.
4. **A shared review is a snapshot: the answers, not the repository.** The page draws everything by
   asking its host a small set of questions. A snapshot holds the answer to each question the page
   would ask to draw the review as it stands: both sides of every shown file, and what each pane on
   the canvas showed. Nothing is recorded while the reviewer works; the snapshot is made by asking
   the engine at that moment. So the same page shows a snapshot with a host that looks answers up
   instead of an engine, and nothing in the page had to learn about sharing to draw one.
5. **It is captured narrowly.** Every shown file, and only the panes the author opened. A reader
   who asks for something else is told in one sentence that it was not part of the review. Skipped
   files are listed with their reasons, not held.
6. **The file is one HTML page**: the snapshot as JSON, and the review app. It opens from disk in
   any browser. Its content policy lets it load nothing and call nothing, so a shared file talks to
   nobody, and what a reader does in it stays with them. The app in it is the same script the live
   page runs, without the schema library: a quarter of a megabyte.
7. **Nothing of the author's machine goes into it** beyond the code shown and the name git signs
   their commits with: the repository's folder is reduced to its name, and why a language server
   did not answer is replaced by the fact that none did.
8. **A reader can comment.** Their comments, marks and canvas are theirs: kept in their browser
   under the snapshot's name, signed with the name they give, and never written into the file they
   were sent. **Save a copy** gives them the file again with their comments among the author's.
9. **Comments come back by reading the copy**: `raven import <file>`. A comment is known by its id.
   One that is new is added under its writer's name, as not sent. One that came before and was
   changed since is taken as it now reads. The reviewer's own are never changed by a file, and one
   they removed stays removed. The code a comment quotes is read from the checkout when the change
   is the same, so a file is not taken at its word about what the code says.
10. **Every comment says who wrote it.** The reviewer's own are signed when written; an edit keeps
    the writer. Passed on to an agent, a comment by somebody else says whose it is.
11. **The file format is part of the protocol**, beside the schemas (`packages/protocol/src/page.ts`,
    `capture.ts`), in modules that carry no schema. Code that runs in a browser takes values only
    from those; a test builds the pages and fails if the schema library is in one.

## Checked

- The records: a new log starts with its header; a version 0 log is migrated with its backup and
  its place becomes the canvas; a newer log or canvas is refused and left as it is; a canvas that is
  no canvas is not kept.
- The snapshot of a review with a pane of every kind: what it holds, under which names, that it
  passes its own schema, and that no folder of the machine it was made on is in it.
- The file: a snapshot with script ends, comment openers and line separators in its text comes back
  as it went in; a page that passes its own script on makes the same file; a file that is no shared
  review, one from a newer raven, and one with a part missing are each refused with the reason.
- A reader's page with no engine: shared answers as the engine gave them, the sentences for what
  was not shared, the author's comments closed to change, the reader's own signed and kept between
  visits, and the snapshot unchanged by all of it.
- Coming back: added once, a reworded one taken as it reads and unsent again, the author's edit of
  a reader's comment kept under the reader's name, a removed one staying removed across a restart,
  a forged quote replaced by the code, and a file from a change that has moved on.
- `raven share` and `raven import` as commands, with a file that is no shared review.
- In Chrome, from disk, with a browser that had never seen the review: the author's place, comment
  and side trips; a lookup the author did not make; a reader's comment, their name, a reload; the
  comments sheet; saving a copy; no request made and nothing logged by the browser; the copy opened
  by somebody else; the comment in the author's page after `raven import`.
- Once on the scratch clone of gram, the change of 102 shown files and 12,000 changed lines: made in
  5 seconds, 5.8 MB (1.1 MB compressed), drawn 0.3 seconds after opening, with no path of this
  machine in it.

## Limits

- **A reader cannot look up what the author did not.** Most names in a shared file are not links to
  anything. Searching the files the snapshot holds would answer many of them, approximately; that
  is not built.
- **One canvas is kept for a review.** With a review open in two pages, the page that changed last
  is the one kept.
- **Paseo's panel has no Share button.** The file needs the review app as one script, which the
  command line builds and the plugin's server cannot. `raven share` in the worktree shares the same
  review. Taking a copy in is a command too.
- **A reader's doings are kept by their browser for that file.** A browser that keeps nothing for
  local files holds them for as long as the page is open; saving a copy is what makes them last.
- **Nobody is proved to be who a comment says.** A copy is a file from somebody the author chose to
  send the review to. Its comments are shown under the name in the file, and wait for the author to
  read them before anything is sent on.
- **Commits and histories open only where the author opened them.** Which commit last changed each
  line is there for every shown file; what that commit was is there for the ones the author opened.

## Not built

- A link instead of a file, served by the background process.
- Opening a shared file against one's own checkout, where every lookup works.
- Sharing from Paseo's panel, and dropping a returned copy on the page.
