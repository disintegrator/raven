# 0014 Notes, and lines of inquiry written out

Status: built on the branch `notes`, 2026-11-28. Points 5 and 13 changed by decision 0017: a line
of inquiry opens with a panel on the canvas, and its summary is Markdown. Guides: "Having a change explained" in
`docs/mcp.md`, "The notes" in `docs/records.md`.

## Question

A comment goes from the reviewer to an agent, and needs acting on. The reviewer also wants the
other direction: to ask an agent "explain to me how X works in this PR" and have the answer in
the review, on the code, as a line of inquiry to walk. How is an explanation kept, shown and
written, so that it is never mistaken for a comment?

## Decision

1. **A note is its own thing, in its own record** (`raven.notes`). It explains. It is never sent,
   never counts as viewed, and is no part of the review's answer. The review log stays what the
   reviewer did; a comment and a note share no code path that could confuse them.
2. **Three things can be written about**: lines of a file, a file as a whole, and the change as a
   whole. They are one shape. A line of inquiry has a title (the question), a summary (about the
   change as a whole) and stops; a stop is a file with lines, or a file with none.
3. **Notes are about the code as it stands**: the new side. A note keeps the lines it was written
   about. When they no longer read the same, the note is kept and says so. An explanation that
   quietly points at other code is worse than one that says it is out of date.
4. **Any file can be a stop**, changed or not. How something works runs through code the change
   left alone.
5. **A line of inquiry is not put on the reviewer's canvas for them.** The canvas is where the
   reviewer is, one for a review, and the last to write it wins: an agent writing it would move
   them while they read. An inquiry is listed in the outline, and walking it lays its stops out as
   panes: the first in a file of the change becomes "your place", each other one opens from the
   stop before. That is the lane the canvas already draws for a line of inquiry.
6. **No change to the canvas record.** A pane on a place does not say which note it is for. A note
   shows wherever its lines are shown: in the file's diff, in the whole file, in any pane on that
   place. So a stop is a place like any other, and a note is seen by whoever comes there another way.
7. **The diff keeps a noted line in view**, with the lines around it, as it keeps a changed one.
8. **Both write.** An agent writes a whole inquiry, and writing one of the same title again
   replaces it, so it can refine. The reviewer adds single notes where they would comment, on the
   inquiry being walked or on one of their own. Each note is signed: an agent's "An agent", a
   person's with the name git signs their commits with, else "The reviewer".
9. **Every stop is checked when it is written**: the file is there, the lines are there. The first
   that is not is refused by name. Nothing of a refused call is kept.
10. **Two tools.** `add_inquiry` writes. `describe_review` says what the review compares, its files
    and the changed declarations with their lines, so the agent writes about what the reviewer
    sees. It lists the 300 largest files of a larger change.
11. **The page asks every five seconds** whether anything was written, and says when something
    was. Notes are read from their file each time: the agent's host writes through the background
    process, and Paseo's panel reads through another.
12. **Notes go with a shared file**, with the code each stop shows. A reader of a copy can walk
    them and cannot write any.
13. **A note is plain text** with `code` in backticks, set as text. What an agent wrote is never
    put into the page as markup.

## Checked

- The tools (`mcp.test.ts`), through a real background process: what `describe_review` says; an
  inquiry with a stop on lines, on a file and on an unchanged file; replacing by title; each kind
  of refusal; a review that is gone; the reviewer's note under their own name; a note gone stale
  after the code moved.
- The page (`notes.test.ts`), in Chrome on a small repository: an inquiry arriving while the page
  is open; walking it; a note under a line the diff would have folded; notes about a file and in
  an unchanged file; stop to stop; an inquiry replaced under open panes; the reviewer's own notes,
  signed, on their own inquiry and on the agent's; removing a note and an inquiry.
- A snapshot carries the notes (`share.test.ts`).

## Not tried

- An agent asked the question for real. The tools were called by tests, not by a model.
- Paseo's panel. The page is the same code; it was not opened there.
- A shared copy with notes in it, in a browser.

## Not built

- A command for a shell (`raven note`): notes are written through the tools or the page.
- Notes on removed code (the old side).
- Editing a note in place: remove it and write it again.
- Comments on a note, or turning a note into a comment.
- Showing the lines a note is about as marked, beyond its place under the last of them.
