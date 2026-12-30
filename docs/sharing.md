# Sharing a review

> This is the TypeScript reference. For the Blood program see the [current guide](../blood/docs/sharing.md).

A review can be handed to somebody as one file: the change, your comments, and the lines of inquiry
you followed, with the code they show and the follow-ups asked under their notes. The file opens in
any browser. Its reader needs no repository, no raven and no network, and can comment and send the
file back.

```sh
raven share                       # the review of the checkout you are in
raven share ../feature-tree       # another checkout or worktree
raven share --out ~/review.html   # choose the file's name
```

```
Saved ~/Downloads/add-widgets.raven.html (1 MiB).
It holds both sides of 9 shown files, 3 comments and 4 side trips from 2 files.
That is source code: send the file only to those who may read it. It opens in a browser, and its
reader can comment; "raven import <file>" takes their comments into this review.
```

In the review's page, **Share** in the header saves the same file through the browser. It shares
the same review, because comments, marks and the canvas are kept with the review and not with the
page.

The file is made on your machine and goes nowhere until you send it.

With no `--out`, it is saved in the folder you are in. Unless that folder is inside the repository:
a file there would show up in the change it is about, and in the next commit made without looking.
Then it goes to your Downloads folder, or to the system's temporary folder when you have none, and
the command says where.

## What the file holds

- **The change**: both sides of every file the review shows, the list of files that rules skipped
  with the reason for each (not what is in them), the base, the totals.
- **The review**: your comments, and what you had marked as viewed.
- **The canvas**: the files you had open, each side trip, the order you opened them in, and where
  you were.
- **What each pane showed**: the answer to a name you looked up (from the language server when it
  had answered), the lines of a place, the commits behind a declaration, a commit and its pull
  request. And for each shown file, which commit last changed each existing line.
- **Your name**, as git signs your commits with it, and the date.

It does not hold where the repository is on your machine, your settings, why a language server was
not available to you, or any file the review does not show.

It is as large as the code it shows, and the review app: a change of 102 files and 12,000 changed
lines makes a file of about 6.4 MB, of which 0.9 MB is the review app, which every file carries.

## What a reader can do

They open the file. A bar says whose review it is and when it was shared.

- Read the change as you see it, in outline or by file, with your comments under their lines.
- Walk your side trips, close them, and open them again from where you opened them: the same
  question has the same answer.
- Mark what they have read, and comment on any line. Their comments are signed with the name they
  give in the bar ("A reader" until they give one).
- Press **Save a copy** to get the file again with their comments in it, and send that back. Or
  copy their comments as Markdown.

What they do is kept in their browser, for that file, until they save a copy. It never changes the
file they were sent.

A reader cannot look up what you did not: the file holds answers, not a repository. Asking for a
name, a commit or a history that is not in it gets one sentence saying so. What changes the review
itself (the base, the rules, what is shown) is not on offer.

The file loads nothing and calls nothing: its content policy forbids it, so what a reader does in it
stays with them.

## Taking comments back

```sh
raven import ~/Downloads/add-widgets.raven.html      # in the checkout the review is of
```

```
Took in 2 new comments, from Rae Reader. They are in the review now, not sent yet.
```

They appear in the review under their writer's name, beside your own, and go to the agent with
yours when you send (each says who it is from). The rules:

- A comment that is not in your review yet is added. One that is, is not added twice.
- A comment you took in before, and that its writer has changed since, is taken as it now reads,
  and counts as not sent again.
- Your own comments are never changed by a file.
- A comment you removed stays removed, however often you read the file.
- When your change has moved on since the file was made, the command says so. The comments are
  taken in all the same, at their file and line.
- The code a comment quotes is read from your checkout when the change is the same, not from the
  file.

A reader who has the change checked out can do the same with the file you sent them: `raven import`
there brings your comments into their own review, under your name.

## Options

| `raven share` | Meaning |
|---|---|
| `DIRECTORY`, `--dir` | The repository or worktree whose review to share (default: where you are) |
| `--out <file>` | Where to save it (default: named for the review's title; see above for the folder) |
| `--title <text>` | Name the review this |
| `--base <ref>`, `--head <ref>`, `--no-pr` | As for `raven review`: they say which review it is |
| `--json` | Print one record: the file, its size, and what it holds |

| `raven import` | Meaning |
|---|---|
| `<file>` | A shared review, or a copy of one that a reader saved |
| `DIRECTORY`, `--dir` | The repository or worktree whose review takes the comments (default: where you are) |
| `--base <ref>`, `--head <ref>`, `--no-pr` | As for `raven review` |
| `--json` | Print one record: how many were added, changed and already there |

## Not yet

- A link instead of a file.
- Taking a returned copy in from the page.
- Opening a shared file against your own checkout, so that lookups its author did not make work.
