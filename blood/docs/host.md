# The host

`raven host` is one review of one checkout, over standard input and output. It runs in the foreground
and leaves nothing running: no port, no service, no background process. What the lines say is
[the contract](contract.md); this is how the program behaves. These are the direct host's lines. A
supervisor that starts with `hello` instead uses the [embedding protocol](agents.md#inside-another-program).

```sh
blood build raven.main -o out/raven
out/raven host --repo DIR                 # for the page
out/raven host --repo DIR --agent         # for an agent's tools, beside it
echo '{"id":1,"command":{"type":"open"}}' | out/raven host --repo DIR
```

| Flag | |
| --- | --- |
| `--repo DIR` | A folder in the checkout. Default: the working directory |
| `--base REV`, `--head REV` | Used when `open` names none. A base the reviewer chose in the review comes first |
| `--state DIR` | Keep reviews here instead |
| `--agent` | Speak for an agent |

## The lines

- Send `open` first. Until then, and after a restart, everything else is `stale_snapshot`. If an `open`
  fails, what was open stays open.
- Several requests may be sent at once. A language-server lookup can finish after later requests;
  match answers by `id`. Events can arrive between answers.
- A line is at most 1 MiB. One that is no request is answered `bad_request` under its `id`, or under `0`
  if that can't be read: number requests from 1.
- Only messages go to standard output. A sentence for a person goes to standard error.
- It ends, with 0, when its input ends or nobody reads its output. If it is reading a change then, it
  finishes that first: up to Git's time limits. To stop it at once, end its process group.

## Two processes

The page has one, an agent another. Each refuses what is the other's to say; `docs/contract.md` has the list.
So an agent can't mark, comment, send, acknowledge, change rules or allow a repository's tools, whatever its
bridge lets through. It is given:

- comments and questions that were sent, never a draft, nor a ticket the reviewer did not send;
- its own notes, and of the reviewer's only the titles of their lines of inquiry;
- no folds let go by a draft: that would say where the draft is;
- no events. It does see marks and where the reviewer is.

They meet in the store. The page's process looks every half second, and says `review_changed` for what an
agent wrote, `go_to` for a place shown, and `agent_waits` while one asks for an answer (`take`, at least every
five seconds). The agent's reads the store with each command, so its next answer has what was sent since. Its
`open` follows the base, the head and the files the reviewer has open, unless it was started with others. It
changes neither the page's snapshot nor what is stored.

The page's process also compares the checkout with what is open, while nobody asks for anything: every two
seconds, or less often where that takes long. `change_stale` is said once for each `open`. A request that
comes during a comparison waits for it to end. A checkout that can't be read is looked at again later, and
nothing is said, with one exception: when it has come to hold more than Raven will stage it is called stale,
and the next `open` says which file it is.

`--agent` keeps the agent of an honest bridge in its place. It is not a sandbox: an agent with a shell can run
`raven host` without the flag, or write the files.

## Sending

1. `prepare` gives a ticket and the text. The page shows the text; the person agrees.
2. The bridge puts the text in the conversation.
3. `ack` with the ticket. Do this only once the text is in for good.

An acknowledgement marks each comment or question that still has the revision that was staged. One
reworded since, here or by another process, stays to be sent. Repeating it does nothing.

If the host or the bridge stops between 2 and 3, `ack` with the old ticket still works after a restart.
Without the ticket, `prepare` gives the same one as long as the answer reads the same; if the code moved
meanwhile the line numbers may differ, and then it is another. So a bridge should write the ticket down
before it sends. The last 64 tickets are kept.

An approval covers everything, so `prepare` with `approve` first compares the checkout with what is open. If
it differs, that is `stale_snapshot`, whether or not `change_stale` was said: open again and look. If it
can't be compared, that is `failed`. Either way nothing is staged. The text names the state that was
reviewed: a commit, or for the working files the start of their tree's id. An edit made after the
comparison isn't noticed, and that id is how to tell. Acknowledging doesn't compare: it records what was
already sent.

With no conversation to put the text in, `send` takes the place of steps 2 and 3, and an agent's process does
`take` and `took`. The text is kept until then. `send` is refused if the answer reads otherwise by now than
what the ticket stands for.

An approval's ticket is random and kept until acknowledged, so a later approval of the same change is a
new one. Nothing else of an approval is recorded.

## What stays right when the code changes

On each new snapshot:

- A mark goes by its unit's key, else to the only unit with the same fingerprint, else nowhere. It waits
  in the store, and shows again if its unit comes back.
- A comment or question does the same, then follows its lines: to where its quote is now, if that is in
  the file once. If not, its lines stay as they were, so **show the quote and don't trust the lines**.
- `outdated` means its unit is no longer in the change. An edit inside the unit doesn't make it so.
- A note follows its lines the same way, in any file at head. `outdated` there means that they read
  otherwise now, or that the file is gone.
- A fold holds while its lines read the same and are still lines the change adds or removes.

The host fills in `quote` itself. A file with no text to show takes a comment on lines 0 to 0. Lines
may be outside the unit, as context rows are, but not outside its file.

## The store

`$XDG_STATE_HOME/raven-blood`, or `~/.local/state/raven-blood`. The other Raven keeps its own elsewhere,
and neither reads the other's.

```
reviews/<review_id>/review.json         everything the reviewer did, and tickets
reviews/<review_id>/seen/<sha256>       what a unit read when it was marked; at base, if it was deleted
reviews/<review_id>/page.json           what the page keeps for itself
reviews/<review_id>/waiting             touched by an agent that waits
reviews/<review_id>/.review.json.lock
```

- Folders are 0700, records 0600.
- Every change locks the review, reads it afresh, changes it, and puts a whole new file in place, synced
  to disk before the answer. A process that is killed leaves the old review or the new one, and loses its
  lock with its life. A lock that isn't free in 5 seconds is `failed`.
- A record that is damaged or of another version is `failed`, and is never written over.
- At most 32 MiB a review, 2,000 comments and questions, 64 KiB each and as much quoted, 1 MiB in one
  message, 200 lines of inquiry of 40 stops, 48 KiB a summary, 400 folds.

## Not here

- Being killed in the middle of a write can leave a temporary file beside `review.json`, which nothing
  removes.
- Reviews are never removed. A checkout that moves to another folder starts new ones.
- Locks and renames need a local file system.

## Tests

From the repository root, after building `blood/out/raven`:

```sh
(cd blood && blood test raven.host)   # carrying along, notes, folds, staging, the record
./scripts/tool.sh hostcase            # real repositories, several processes, restarts
./scripts/tool.sh hostcase workflow   # one review across processes and protocols; needs embedded assets
```
