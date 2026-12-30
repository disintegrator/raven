# Sharing a review

A review can be handed to somebody as one HTML file. It holds the change, the comments, the notes and what
your open panels showed. It opens in a browser from disk. Its reader needs no repository, no Raven and no
network, can comment, and can send the file back.

```sh
raven share                                 # the review of the checkout you are in
raven share ../feature --out ~/review.html
raven import ~/Downloads/review-rae.raven.html   # in the checkout the review is of
```

**Share** in the page saves the same file through the browser. A page inside Pi Roam can't save files: use
`raven share` there.

| `raven share` | |
| --- | --- |
| `DIRECTORY`, `--repo DIR` | A folder in the checkout. Default: this one |
| `--out FILE` | Where to save it. An existing file of that name is replaced. A folder gets the usual name in it |
| `--title TEXT` | Default: the repository's folder and branch |
| `--base REV`, `--head REV`, `--state DIR` | As for `raven review` |
| `--json` | One record: the file, its size, and what it holds |

`raven import FILE` takes the same flags, but for `--out` and `--title`.

Without `--out` the file goes into the folder you are in, under a name that is free. If that folder is inside
the repository it goes to `~/Downloads`, or else to the temporary folder: it would otherwise be part of the
change it is about. Only you can read it until you say otherwise (0600).

## What is in the file

- Both sides of every shown file, with their colours, and the list of skipped ones with why.
- Comments, questions with their replies, lines of inquiry, folds, and what was marked as viewed.
- The canvas, and the answer to each question behind its panels: names looked up, lines, history, commits.
- 60 lines around each note in a file that isn't part of the change.
- Who last changed each line, for as many files as can be read in 5 seconds.
- Your name, as Git has it, and the time.

Not in it: where the checkout is, your email or a commit's, settings, rules' list, language servers, what is
prepared or on its way to an agent, words you haven't saved, and files you didn't open that the change leaves
alone. An answer that names the checkout's folder is left out. Text is not searched for secrets: **the file is
source code, comments and all, and somebody has to decide who may read it.**

A name that a language server was asked about is asked again: for up to 30 seconds by the command, 10 from the
page. One that isn't answered by then has its answer by text.

At most 64 MiB. Beyond that, `share` says so and makes nothing.

## What a reader can do

Read, walk the panels, mark, comment, and say their name in the bar. What wasn't looked up says so in a
sentence. **Save a copy** gives them the file again with their comments in it.

What they write is kept in their browser, for that file: up to 2 MiB. Where the browser keeps nothing for a local file, the
page says so, and asks before it is closed. Two tabs of one file join what they wrote. The file they were sent never changes.

A reader's comments can be changed in the browser they were written in, also in a copy. Everybody else's can't.

## Taking a copy in

The file is read as text. Nothing in it runs, and the browser part of it is never looked at.

- It has to be of **this review**, or of **the very same change**: both trees equal. Any other checkout refuses
  it, and nothing is written. This is how a colleague takes your comments into their own review.
- Your own comments are never changed, whatever the file says of them. Marks, notes and questions are never taken.
- Each comment comes in once, unsent, under its writer's name. One you deleted stays away.
- One its writer reworded is taken as it now reads and counts as unsent. If you had reworded it too, or it waits for an
  agent, yours stays and `import` prints theirs.
- The code a comment quotes is read from the checkout when the change is the same. If the code moved on, a comment
  follows its lines where they are found once, and else stands with the file's quote.
- One comment that can't have come from a page refuses the whole file.

**Nobody is proved to be who a comment says.** The name is what the file says. And a file somebody sends you is a web
page of theirs: open it as you would any other. `raven import` runs none of it.

## The format

`contract/share.blood`: `ShareFile` as JSON, in `<script type="application/json" id="raven-data">`, where
`page.html` has `<!--raven:data-->`. Every `<` in it is written `\u003c`, so nothing in it can end the element. The
page's own content policy allows its one script, by hash, and no request of any kind.

- `key` is a random word that the review keeps. It says where a copy belongs. `id` is the file's own.
- A comment's id is `key.c1`, or for a reader's `r<browser>.<visit>.<n>`. It keeps that id wherever it goes.
- `known` has answers by `asked_as(command)`, which leaves out the snapshot it was asked of.

`host/share_make.blood` makes it, `host/share_import.blood` and `share_record.blood` take it in, and
`web/app/offline.blood` is the host inside it. The browser's part, `web/browser/offline.js`, only moves bytes.

## Tests

```sh
RAVEN_BIN=out/raven bun test ./share/e2e.ts      # the commands
RAVEN_BIN=out/raven bun test ./share/page.ts --timeout 30000   # Chrome: shared from the page, read from disk, and back
bun web/build.ts --check                          # the host inside the file, among the page's tests
```

`page.ts` needs a program with its page inside (`bun cli/build.ts`), or `RAVEN_PAGE` naming one.
