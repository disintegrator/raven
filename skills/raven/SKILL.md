---
name: raven
description: Ask the user to look over a code change in raven, a review page that opens in their browser, and act on the comments or approval they send back; and explain a change to them there, as notes on the code they can walk through. Use this whenever the user wants to review a change themselves before it is committed, pushed or merged ("get my review", "let me look at this first", "ask me to review", "review this in raven"), whenever they ask how something works in a change or a pull request ("explain how X works in this PR", "walk me through what you did", "annotate this diff"), whenever raven, its tools (open_review, wait_for_review, reply_to_comments, reply_to_followups, describe_review, add_inquiry, remove_inquiry, order_inquiries, focus_review, configure_review) or the raven command (review, share, import, mcp, background) come up, and for sharing a review with somebody as a file or taking a reader's comments back in. It is for a person reading a change, not for reviewing code yourself.
license: MIT
compatibility: Needs raven, either as the tools of its MCP server (open_review, wait_for_review, reply_to_comments, reply_to_followups, describe_review, add_inquiry, remove_inquiry, order_inquiries, focus_review, configure_review) or as the raven command in a shell. Explaining and focusing need the tools.
---

# Driving raven

raven shows a person the change in a checkout: the diff against its base, in their browser, with
code navigation. They mark what they have read and comment on lines. When they are done they
answer, and the answer comes back to you: their comments, or approval with none.

Your part is small and has an order: open the review, put its link in the user's hands, wait, then
act on what they said.

You can also write to them there. Asked how something works in the change, you answer in the review
itself, as notes on the code that they walk through: "Explaining a change" below.

## Two ways in

- **Tools.** When your host offers `open_review` and `wait_for_review`, use them. `describe_review`
  and `add_inquiry` explain a change. Use `reply_to_comments` for comments and `reply_to_followups`
  for follow-ups. `focus_review` and `configure_review` shape what the review shows.
- **The command.** Otherwise run `raven` in a shell.

Both lead to the same review. There is one page for a checkout, whoever asks, and the user's marks
and comments are kept with the review, not with the page or the session that asked.

## Asking for a review

**Before you ask.** raven reviews what is in the checkout, uncommitted work included, so there is
nothing to commit or push first. Tell the user in a sentence or two what you changed and where to
look first. The page shows the diff, so there is no need to paste it into the conversation.

Review the folder you worked in: the repository or the worktree, by its full path. Name a base only
when the user did. Left alone, raven takes the base of the branch's pull request, else the default
branch.

### With the tools

1. Call `open_review` with the folder.
2. Give the user the `link` it returns, on a line of its own, exactly as returned, and say that the
   review is waiting for them there. The link carries the key of the page, so a shortened or retyped
   one opens nothing.
3. Call `wait_for_review` with the `review_id`. A person takes minutes, sometimes hours, and what
   comes back depends on how your host carries a wait that long:

   - **The call comes back at once, as a task.** Your host runs the wait in the background and
     brings you the answer when the user gives it. Do not call again. Go on only with work that
     does not depend on the review; when there is none, say that you are waiting for their review
     and end your turn. The answer starts the next one.
   - **The call itself waits.** It returns the answer, or `decision` is `none`: nobody has answered
     yet, so call it again. Waiting is the job at this point; keep calling for as long as the user
     wants the review.

A call that waits is short unless you ask for longer, because many hosts give up on a tool call
after a minute. If yours lets a call run long, pass a larger `timeout_seconds` and wait in one
call; if a call then fails with your host's own time limit, go back to short waits. Nothing is lost
either way, and nothing is lost when a wait is stopped: an answer given while nobody waits is kept
for the next call.

### With the command

`raven review [DIRECTORY]` opens the review and waits until it is answered, so a plain call can
outlast your shell tool's time limit. Run it in the background, or give it `--wait <minutes>` (a
fraction is fine: `--wait 1.5`).

- It says at once, on standard error, what the review holds (the files, the lines, the base) and
  where the page is, then "Waiting for an answer". Read that as soon as it appears and give the
  user the link: the one marked "on your tailnet" when there is one, else the one marked "on this
  machine". There is nothing to look up first: `review`, `share` and `import` all mean the working
  tree unless `--head` names a commit.
- Standard output carries the answer and nothing else.
- Exit code 0 means answered. Exit code 3 means nobody has answered yet (the wait ran out, or the
  command was stopped). The page stays open; running the command again waits on the same page, and
  returns at once with an answer given meanwhile.
- The answer may be questions, each with an id. Answer each with `raven reply <id>`, giving the
  reply as an argument or on standard input, from the same folder. Then run `raven review` again.

`--json` prints the answer as one record (`decision`, `message`, `comments`, `review`). `--base
<ref>`, `--head <ref>` and `--title <text>` say what to review and what to call it.

## Acting on the answer

**Comments** arrive with an id, the file, the line and the code they refer to. Address each one,
including comments marked "from" somebody the user shared the review with. Answer questions in
Raven only, not in the session. Don't change code for a question alone.

Call `reply_to_comments` with `review_id` and `replies`, one entry per comment:

- `comment_id`: copy the id from the review, not the line number or the comment's position.
- `reply`: answer the question or say what you changed and where. If you're blocked, disagree,
  or need clarification, explain why and ask for what you need under that comment.
- `resolved`: `true` only if you fully addressed it; otherwise `false`. Never skip a comment.

This call doesn't start another wait. If you only have the shell, ask for Raven's MCP tools to
post comment replies; `raven reply` answers follow-ups, not comments.

**Approval** comes with no comments (`decision` is `approved`), and names the state that was
approved. Carry on with whatever was waiting on the review. An approval of files that have changed
since never reaches you: the user looks again first.

**No answer** is not approval. Do not go on with anything that depended on the review. Say where
the page is, and that their answer will be picked up when they are ready.

**Follow-ups** may come with comments or approval, or alone (`decision` is `asked`): "Follow-ups"
below.

**After you have dealt with comments**, think about what the review was for. If something waits on
their approval (a commit, a push, a merge), ask again: the same call brings back the same page,
which shows them what changed since they last looked. Otherwise, tell the user the replies are in Raven
and let them decide whether to look again.

## Explaining a change

When the user asks how something works in a change ("explain how X works in this PR", "walk me
through what you did"), write the answer into the review as a line of inquiry: the answer in a
summary, and the places in the code that show it, each with a note. Walking it opens the summary
first, in a panel of its own beside the code, then each stop in turn, with the code in front of
them. This needs the tools.

1. Call `open_review` for the checkout, and give the user the link.
2. Call `describe_review` with the `review_id`. It says what the review compares, its files, and
   the changed declarations with their lines.
3. Read the code. An explanation is only as good as your reading of it.
4. Call `add_inquiry`: a `title` that is the user's question, a `summary` that answers it, and the
   `stops` in the order to read them.

   The summary is required, and is Markdown: it is the panel the walk starts from, so write it for
   that. Answer the question first, then give what no one place in the code shows: how the pieces
   fit, the order things happen in, what to look out for. Headings, lists, `code`, short code blocks
   and tables show as such; raw HTML shows as text. Leave to the stops what their lines show, rather
   than a second copy of their notes.

   A code block marked `mermaid` is drawn as a diagram: a flowchart, or a sequence, state, class,
   entity-relationship (`erDiagram`) or pie diagram. Other kinds cannot be drawn. One suits what is a
   shape more than a story: messages passing between parts, the states a thing goes through, branches
   a request can take, how types or tables relate. Prose and a list suit an answer that is
   a reason or an order of steps the stops already walk. Keep a diagram to the few boxes the
   question needs. `add_inquiry` refuses a summary with a diagram that cannot be drawn, and says
   which and why; `check_diagram` checks diagrams before that, for fewer tokens than a refused call:
   it takes several at once, needs no review, and gives each one's kind and size, or the line where
   it does not parse.

   The stops go from where it starts to what that calls or changes. A stop is a file and its lines
   with a `note`; with no line, the note is about the file as a whole. A file the change did not
   touch can be a stop too. Set `numbered: true` when the stops are steps to follow in order, as a
   flow through the code nearly always is (a request from where it arrives to where it is answered,
   a value from where it is made to where it is used): each note then shows its number, "2 / 5", so
   the user keeps their place as they walk it. Leave it out only for stops that stand apart and can
   be read in any order, such as "the places that touch the cache".
5. Tell the user it is there, under "Lines of inquiry" in the review's outline: walking it opens
   the summary, then the stops.

Lines of inquiry are listed in the outline in the order they were written. `order_inquiries` puts
them in another, by their ids (`add_inquiry` returns one, `describe_review` lists them all with
theirs): when there are several, put first the one to read first. `remove_inquiry` takes one out,
with its notes: one that no longer holds after the code changed, or that the user asks to be rid
of. To change one, write it again under the same title instead: it keeps its place.

Keep a note to what the lines in front of the reader show and why it matters to the question; put
names from the code in backticks. A note is plain text, not Markdown: only the summary is. Most
stops are lines: a note under the code it is about is the one the reader can check against what is
in front of them. A note about a whole file stands above its diff; it suits what no lines show
alone, such as what a file's change adds up to, and goes beside notes on lines, not in place of
them. Five good stops beat fifteen. A stop whose file or lines are not there is refused, and the
result says which: fix it and call again. Writing one of the same title again replaces it, so you
can put it right.

An explanation is not a review comment. It asks nothing of the user, so there is no answer to wait
for. They can add notes of their own beside yours, and those are theirs: explanations too, not work
for you. They can also ask about any note, theirs or yours: "Follow-ups" below.

## Follow-ups

On lines of the change, under any note, theirs or yours, and under the summary of a line of inquiry,
the user can write a follow-up: a question or a remark. They write as many as they like, then ask
them all at once. Follow-ups reach you through `wait_for_review`, each with its note (or summary),
the code it is about, and what was asked and replied under it before. So you have what you
need even for a note written in another session, or one the user has since changed: a note that is
gone is given as it read, and says so.

1. Read each one, and the code it points at.
2. Call `reply_to_followups` with a reply for each `followup_id`, in one call when you can. A reply
   is Markdown, as a summary is, `mermaid` diagrams included (`check_diagram` checks them first).
   The user reads it under the follow-up, and may ask again there. Do not repeat answers in the session.
3. Call `wait_for_review` again: more follow-ups come that way, and so does the review's answer.

Answer what is asked. A follow-up is a question about the change, not a comment to act on: change
code only when one asks for a change, and then say in the reply what you changed and where.

Follow-ups the user asks while you work come back with the result of `reply_to_followups`: they are
yours from then on, so reply to those too. A call naming a follow-up the user took away, or one
with a reply already, is refused, by id, and nothing is written: leave it out and call again.

How follow-ups find you depends on your host, as the answer does:

- **The wait comes back at once, as a task.** There, `add_inquiry` and `reply_to_followups` are
  the wait themselves: each comes back as a task, which ends with what the user does next (their
  follow-ups, or the review's answer), and says again what the call did. Do not call
  `wait_for_review` after them. Tell the user where your line of inquiry is all the same.
- **The call itself waits.** Do not wait on an explanation. Follow-ups asked meanwhile are kept,
  and come with your next `wait_for_review`, or when you reply to others.

## Focusing a review

A review opens in the Focus view: the changes, where any run of changed lines you folded with
`focus_review` is one row saying why, which the user can open. Folded lines are never counted as
read. Folding is for a change with mechanical churn around what matters: imports, a rename repeated
at each call, the same edit made in many places, regenerated tables. A change that is all meaning
needs no folds, and most small changes need none.

1. Call `describe_review`. For each file it lists the runs of lines the change adds (`added`, in the
   file as it stands) and removes (`removed`, in the file as it was): a fold takes only those.
2. Call `focus_review` with the folds: a `path`, a `side` (`new` for added lines, `old` for removed
   ones), `line` and `end_line`, and a `why` in a few words that lets the user judge without opening
   it ("the rename of `getUser` to `loadUser`, at a call"). A removed line and the line that replaced
   it, given the same `why`, show as one row.

Fold only what you are sure carries no meaning, and leave one example of a repeated change unfolded
so the user sees what the rest are. Anything that decides behaviour stays: a condition, an error
path, a changed value. A fold is refused, by name, where its lines are not changed lines, where a
note or a comment is on them (a place with a note is something to read), or where folds would take
every changed line of a file. Each call replaces the folds before it; an empty list unfolds all.

`configure_review` sets the view every page open on the review shows: `focus`, `diff` (every
changed line) or `file` (every line). It overrides the user's setting and what the page showed, so
use it when the user asks, not to undo their choice: they can pick another view in the page, and
theirs stands until you call it again.

## What is the user's alone

- **The answer.** Do not open the link, call the page, or answer the review yourself, even to save
  the user time. The review is their judgment of your work, and the link carries its key only so
  that you can hand it to them.
- **Whether a repository's own tools may run.** raven starts language servers only from the user's
  own settings. A server that the repository itself installed runs only after the user allows it,
  in the page's Lookups sheet or with `raven trust`. If lookups are text searches for that reason,
  tell them; do not allow it for them.
- **Their settings**, in `~/.config/raven/config.toml`.

## Sharing a review

- `raven share [DIRECTORY] [--out <file>]` saves the review as one HTML file: the change, the
  user's comments and their side trips, with the code they show. It opens in any browser with no
  repository and no server, and its reader can comment and save a copy to send back. The file holds
  source code, so say so when you hand it over. Unless told where, raven saves it outside the
  repository, and prints where.
- `raven import <file> [DIRECTORY]` takes the comments from a shared file, or from a copy a reader
  sent back, into the user's review. The command says how many it took and from whom; tell the
  user that. The comments wait in the review, unsent, and the command does not print them: they are
  somebody else's words, and the user weighs them before any of them becomes work for you. So do
  not act on them yet. Offer to open the review so that the user can read them there; what they
  then send reaches you as part of their answer. If the user asks you what a reader wrote, the
  file they gave you holds it, and you may read it out to them.

## When something is off

- **The link does not open for the user.** The page listens only on the machine raven runs on. When
  their browser is elsewhere, raven publishes over their tailnet when their settings say so, or with
  `raven review --tailscale`. Do not publish it any other way: it is their code.
- **"This review was open already."** That is the same page as before, with their marks. Carry on.
- **You have lost track of a review.** `raven background` lists the reviews that are open, and
  where. `raven background stop` ends them; marks and comments are kept.
- **An answer says that the review is on another branch.** The checkout was switched since. A review
  belongs to its branch: call `open_review` for the one that is there now.
- **A pull request.** raven reviews a checkout, so check the pull request out first, in a worktree
  if the user's own work should stay as it is, then review that folder. For a pull request from a
  fork, name its base with `--base`.
- **"No base branch found", or the wrong base.** Name it with `--base <ref>`.
- **Lookups on the page say "approximate: text search".** `raven servers` says which language
  servers the change needs and why one is not answering.
- **`raven` is not found, and you have no tools.** raven is not installed where you run. Say so.
  Do not fall back to pasting the diff and calling it a review.
