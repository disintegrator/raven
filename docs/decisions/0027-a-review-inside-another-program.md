# 0027 A review inside another program: `raven host`

Status: built, 2026-12-30. Asked for by the user. Guide: `docs/host.md`.

## Question

The user works in Pi Roam and wants the review in a pane there, with an agent's tools beside it, and
nothing left running when the pane goes. `raven mcp` is made for the opposite: its pages and its
language servers live in a background process (0008) that outlasts whoever asked. How does another
program show a review and own everything it starts?

## Decision

1. **A program of its own, in the foreground: `raven host`.** One checkout, one engine, one review,
   over standard input and output. No port, no socket, no background process. `raven review` and
   `raven mcp` stay as they are.
2. **Its language servers stay in its process group.** Everywhere else a server leads a group of its
   own (`lsp/session.ts`), so that stopping it stops what it started; but such a group is out of reach
   of whoever ends raven's, and a killed raven would leave it. Here the group is the supervisor's to
   end, after a normal exit too. raven never signals it, and signals only the processes it started
   itself: what those started it would know by an id at most, which could be another's by the time it
   is signalled. That hears its input end; one deaf to it, stopped for its memory or for being idle,
   stays until the group ends. Raven's own ending is bounded, and stops a server that is still starting.
3. **The same session, page and words.** `ReviewSession` answers what the page asks, whether HTTP or a
   line of JSON brought it. The page is the one script of 0015, which finds in its configuration that
   it is hosted and takes a client that asks through a `MessagePort`. The text an agent is given for
   follow-ups is the one `raven mcp` gives (`agent.ts`).
4. **The page is served by the host, and trusted with nothing.** It is one HTML file for a sandboxed
   frame with no origin, and carries a content policy of its own that lets it call nothing. It has one
   port, over which its host lets four methods through. The served pages of `raven review` keep their
   headers, which still refuse to be framed.
5. **An answer is staged, sent by the host, then acknowledged.** There is a conversation to send to, so
   nothing waits and nothing is kept for a next command, unlike 0008. A ticket stands for the answer
   as it was shown: marking goes by it, only what still reads as it was sent is marked, and the same
   answer keeps its ticket until then, so a host that lost its way between sending and
   acknowledging can go through it again without sending twice. The ticket of comments and follow-ups
   is a digest of the review, their ids and revisions, and the text, so it is the same after raven was
   started again, with nothing more kept on disk. An approval is recorded nowhere, so its ticket is
   random: a digest would make every later approval of the same change the same one.
   Two processes can have the same review open, and one may send a comment as it read before the other
   changed it. So the log is read again in the step that marks it, and a comment that reads otherwise
   there stays unsent. Nothing locks the log: a change another process writes in the instant between
   that reading and the mark would still count as sent. Closing that takes a lock, or the revision in
   the record; it was not thought worth a new version of the record.
6. **Follow-ups are asked and taken in one step**, at the acknowledgement: until the conversation has
   them they are drafts, and a reply takes no others with it, unlike 0026's `reply_to_followups`,
   whose agent would otherwise not hear of them.
7. **One target.** No request names a folder. The program that hosts a review starts one for each.
8. **The page around it may say how it looks** (asked for by the user after the first version was in use):
   a theme of named values, whole each time, and the files of two fonts. Not a stylesheet or a map of
   variables: those would make every class and variable of the app something a host can depend on, and
   could load things. The values are checked in the frame (`web/appearance.ts`), and raven's process
   hears nothing of them. It is still version 1: each side passes over what it does not know.

## Left out

- Opening links from the frame, and its clipboard: whether it may is its host's to say.
- Following a change of branch, and comments written in another process: `docs/host.md`, "Limits".
- A version negotiated between the two: `hello` says 1, and a host that knows no 1 stops there.

## Checked

- `cli/test/host-program.test.ts`: the protocol and what is not one; staging, marking, rewording in
  between (also by another process), repeating, and the same tickets after a restart; an agent's calls;
  ending in time with a server behind a launcher that ignores its input ending and SIGTERM, or one that
  never answers, and nothing left once the group is ended.
- `cli/test/hosted.test.ts`, in Chrome: the page in a sandboxed frame under a policy like Pi Roam's,
  commented on, refused, sent, and a follow-up asked and replied to; every button in sight at 370 pixels.
  Also a host's look from the first and followed live with a comment being written, what is no theme or
  no font, and 370 pixels again with a host's sizes.
- `core/test/lsp.test.ts`: the group a server is in, what its launcher started ending with it, and
  shutting down while a server starts.
- The compiled binary: `hello`, `describe` and `frame`.
