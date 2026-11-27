# 0008 A background process that serves reviews between commands

Status: accepted and merged to `main`, 2026-11-26. Lifts the first limit of 0007.

## Question

With 0007, the command that asked for a review also served its page. So each review started its own
language servers, a command that was ended took the page with it, and every review had a new
address. What keeps the page, and the servers, between commands?

## Decision

1. **One process serves every review, and outlives the commands.** `raven review` starts it when it
   is not running, apart from itself, and then only asks it for a page and waits. The process ends on
   its own when no review is open in a browser and no command has waited for `web.idle` (30 minutes),
   and its language servers end with it. `raven background` says how it stands; `raven background
   stop` ends it. `--no-background` serves a review from the command itself, as before.
2. **Commands reach it over a Unix socket** in a folder only the person can enter (the system's
   runtime folder, else raven's state folder), one line of JSON a message. No key is needed there:
   the folder is the lock. A command is waiting for exactly as long as its connection lasts, so a
   command that is killed outright is noticed at once.
3. **One page for a checkout.** Asking again for the same checkout (and the same base and head)
   comes back to the same page, at the same address, with the same key. Each page has its own key;
   one page's key opens no other.
4. **An answer does not need a waiting command.** Given while a command waits, the command has it at
   once. Given while none does (it timed out, or has not asked yet), it is kept, and the next command
   that asks gets it immediately. It can be taken back until then. What is handed over is what
   stands at that moment: the comments not yet sent, or approval when there are none.
5. **Comments are marked as sent only when a command has them.** The command says so after printing
   them. If that word does not come (the command died in between), the answer is kept for the next.
6. **The page stays open after an answer.** There is more to read, and the next question will come
   to the same page. It asks every three seconds whether a command is waiting, and shows a bar when
   one is, or when an answer is kept for the next. That asking also counts as use: a page open in a
   browser keeps the process alive.
7. **The address stays the same from day to day**: the process serves on `web.port` (7283), and
   when that is taken, on any free port, saying that the address will not last. It publishes over the
   tailnet once, for all its pages, for as long as it runs.
8. **Language servers are the engine's, so they are shared.** One engine serves every review, under
   the same memory budget and idle rule as in Paseo. A second review of a checkout finds its server
   loaded.
9. **Older code steps aside.** A process started from older source than the command asking it is
   stopped and started anew when no review is open in it; when one is, it is used and the command
   says so.

## Checked

- Through the command, as an agent runs it, each test with a process of its own: started on demand;
  the page staying after an answer; a command killed outright, an answer given meanwhile, taken back,
  given again, and picked up by the next command on the same page; stopping and timing out; two
  commands on one page; a stand-in language server started once across two reviews, and again for
  another checkout; ending on its own; a socket left behind by a killed process; publishing once.
- In a browser: the bar appearing and going as commands start and stop waiting, without a reload;
  sending to a waiting command; approving ahead of the next one; taking that back; the process
  ending under an open page.
- Once through real Tailscale with a throwaway repository, in folders of its own: the page opened at
  its tailnet address, the command was killed, the answer given with nobody waiting reached a second
  command on the same page, and after `raven background stop` nothing was left running or published.

## Not built

- **Pages do not survive the process.** When it ends, or is stopped, its pages and their addresses
  go; the next command gets a new page. Marks and comments are kept, as always.
- **No page that lists the open reviews.** `raven background` lists them in the terminal.
- **Windows.** Not supported (0010). The socket is a Unix one; what another way in would take is
  written there.
- As in 0007: pull requests by address, an install step, and saying who on the tailnet may use a page.
