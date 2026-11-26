# 0007 A review in the browser, asked for by a command

Status: built on `main`, 2026-11-26. The first slice of a host that needs no Paseo.

## Question

About 4% of the source is the Paseo plugin; the engine and the review app are host-neutral. What does
it take to use them without Paseo, the way an agent asks for a plan review with Plannotator: run a
command, the person reviews in a browser, the command prints what they said?

## Decision

1. **`raven review [DIRECTORY]` opens the review and waits.** It starts a server on this machine,
   prints where the page is, and ends when the reviewer answers. The answer is printed: their comments
   as Markdown (the same text the Paseo plugin sends to an agent), or one sentence saying they approved
   with none. With `--json` it is one record: `decision` (`commented`, `approved` or `none`),
   `message`, `comments`, `review`. The exit code is 0 when answered and 3 when not (stopped, or
   `--wait` minutes passed).
2. **Standard output is the answer and nothing else.** Where the page is, and that the command is
   waiting, go to standard error. A caller that reads the output gets only what the person said.
3. **The page knows somebody is waiting.** A bar under the header says so, and "Answer" opens the
   comments as the answer: "Send N comments", or with none written, "Approve with no comments".
   Either ends the review, and the page then says it is closed. The host tells the review app this
   through two optional parts of its client (`waiting`, `approve`); in Paseo neither is set and
   nothing changes.
4. **One review, whichever host.** A review is saved under its pull request, else its branch
   (`reviewIdFor`), by the plugin and the command alike, in the same state folder. Marks, comments
   and the answer about a repository's own tools are shared: a review begun in Paseo carries on in
   the browser. The command learns the branch's pull request, for its base and title, from `gh`;
   Paseo is told by its workspace. `--no-pr` skips GitHub.
5. **The server answers only its own page.** It can start language servers and write attributes
   files, so:
   - the page opens only from a link with a key made for this run (`?t=…`, 192 random bits), and
     every call carries the key in a header, which another site's page cannot send;
   - a request must name the server by an address it was given out under (Host), and one from a
     page must come from the same address (Origin): a hostile site that points its own name at this
     machine is refused;
   - calls must be JSON, so no page can make one without the browser asking first;
   - the page's scripts run only under a nonce, it cannot be framed, and the key does not travel in
     a Referer to sites the review links to;
   - a call that names a folder is about this review's repository, whatever it says;
   - it listens on this machine only.
6. **Reaching it from another machine is publishing it, over the tailnet.** With `--tailscale`, or
   `tailscale = true` under `[web]` in the settings, the command runs `tailscale serve` in the
   foreground as its child, carrying HTTPS on the same port number to the page. Tailscale drops a
   foreground serve when its command ends, so nothing is left published. Only devices on the tailnet
   can reach it, and the page still needs its key. When Tailscale will not publish, the review opens
   on this machine alone and the command says why.
7. **A browser is opened only where there is one**: `$BROWSER` (which a remote editor terminal sets
   to open on the person's own machine), macOS, Windows, or Linux with a display. Elsewhere the
   printed link is the way in.
8. **The change is read ahead.** The server opens the change and starts its language servers as
   soon as it starts, so the page and the first lookup do not wait on them.

## Checked

- The door, request by request with the headers an attacker would send: no key, the key in the
  address only, a "simple" request, a foreign Host, a foreign or null Origin, a body too large.
- The command, run as an agent runs it: comments, approval, stopped, timed out, each with what is
  printed and the exit code.
- Publishing against a stand-in `tailscale`: the command line, the address, refusal, Tailscale not
  connected, and Serve's "turn this on" message, which holds a link but is not the page being up.
- In a browser: the bar, the answer sheet, both answers, the closed page, and a server that goes
  away mid-review.
- Once against real Tailscale (1.104.5) with a throwaway repository: the page answered at its
  tailnet address in 12 ms with the key and refused without it; calls from its own page passed, and
  one without the key or from another site did not; after the command ended nothing was published.

## Not built

- **A process that outlives one review.** Each run starts its own language servers and stops them
  at the end: on a large Go module that is 10 to 30 seconds and several GiB every time. A background
  process, started on demand and stopped when idle, would keep them warm, give the page one stable
  address, and let a review outlast the command that asked for it (an agent's tool call that times
  out ends the session today; marks and comments are kept, the link is not).
- **Reviewing a pull request by its address**, without a checkout.
- **Packaging.** The command runs TypeScript directly on Node 24 and bundles the page when it
  starts. There is no install step yet: it is run from this repository.
- **Telling agents about it.** Nothing yet tells an agent when to run `raven review`; a skill or a
  line in a project's instructions would.
- **Who on the tailnet.** Anyone on the tailnet who has the link can use the page. Tailscale tells
  the server who is asking, so a list of people could be enforced; the machine this was built on is
  a tagged node with no owner to default to, so it would have to be a setting.
- If the command is killed outright (`kill -9`) while its `tailscale serve` child lives on, that
  child keeps the address published to a port nobody listens on, until it is ended.
