# 0016 The Focus view: lines an agent folds away

Status: built, 2026-12-05. Guides: "A focused review" in
`docs/mcp.md`, "The focus" in `docs/records.md`, `[review]` in `docs/settings.md`.

## Question

Tools like meat (github.com/boldsoftware/meat) have a model shorten a diff to what a reviewer needs
to read. raven runs under the agent that wrote the change, over MCP, and that agent already knows
which of its lines are mechanical. How does raven take a focused diff from it, and show it, without
the author of a change quietly choosing what the reviewer never sees?

## Decision

1. **The agent folds; it never writes.** `focus_review` names runs of changed lines, each with a few
   words of why. raven draws the code from git as always: a fold can hide lines, never change them.
2. **Only changed lines, of one side.** A fold is added lines (`new`, numbered as the file stands)
   or removed lines (`old`, numbered as it was). `describe_review` lists both, file by file. Every
   fold is checked when written, and the first that is wrong is refused by name; nothing of a
   refused call is kept. Each call replaces the folds before it.
3. **Never a whole file.** Folds that would take every changed line of a file are refused: leaving
   a file out is what rules do, and rules are the reviewer's. A whole declaration may be folded: a
   rename at a call is often all of a small function's change, and that is the churn there is to
   fold. Its heading still stands over the fold row.
4. **A place with something said about it is not folded.** The user's rule: a note is there because
   something there is worth reading. A fold is refused where a note or a comment is on its lines,
   and one written after lets the fold go when the page draws it. A note about a whole file stops
   no fold: it is about no line. Folds go one by one: a note on an added line lets its fold go,
   while the removed line it replaced, a fold of its own, stays folded and says so.
5. **A fold is never hidden.** In the Focus view each run is one row: how many lines, added or
   removed, and why, with `names` set as code. Folds side by side that give the same why are one
   row, so a line removed and the line that replaced it fold together. Pressed, the row opens where
   it stands.
6. **Folded lines are not counted as read, nor as to be read.** The progress leaves them out of
   both, and says how many there are, with a way to the Diff view, which shows every changed line.
   The user agreed to this (2026-12-05).
7. **Three views: Focus, Diff and File.** Focus is the default. The person's settings can name
   another (`[review] view`). An agent's `configure_review` takes precedence over the settings and
   over what a page showed, on every page open on the review. The reviewer's own choice in the page
   comes last: it is in the address, and stands until an agent asks again. An open page hears of a
   new request within five seconds, takes its own choice out of the address, and says so.
8. **A record of its own**, `raven.focus`, beside the notes, read from the file each time as the
   notes are. A shared copy carries it, and opens in the view its review opened in.
9. **A fold of lines that have changed since is let go.** It keeps the lines it folded, as a note
   does, and is not applied when they no longer read the same.

## Checked

- The model (`packages/ui/test/focus.test.ts`): a fold as one row with no lines kept around it,
  folds that say the same as one row, opening; folds let go for a note, a comment, or being stale;
  folded lines in no unit's progress.
- The tools (`mcp.test.ts`), through a real background process: what `describe_review` lists;
  folds kept with their lines; each refusal; never a whole file; the view an agent sets; unfolding.
- The page (`focus.test.ts`), in Chrome: fold rows and their words; opening one; the progress and
  what it says; Diff showing all; a note letting a fold go; an agent's view reaching an open page
  over the reviewer's choice, and the reviewer choosing again through a reload; the settings' view.
- The settings (`config.test.ts`) and the snapshot (`share.test.ts`).

## Not tried

- An agent folding a real change. The tools were called by tests, not by a model.
- Paseo's panel.

## Not built

- Folding an opened run again: it stays open until the file is drawn afresh.
- Folds in side trips: a pane on a place shows the lines about it, as before.
- A command for a shell.
