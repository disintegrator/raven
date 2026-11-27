# 0012 A skill for driving raven, in the repository and in the binary

Status: built on `main`, 2026-11-27. Guide: "The skill" in `docs/mcp.md`.

## Question

The tools of `raven mcp` (0011) say what they do, and the command prints what it needs. Neither
tells an agent how to behave around a review: that the link goes to the person before anybody
waits, that no answer is not approval, that every comment is dealt with and reported, that the
answer and the trust question are the person's alone. Where do those words live, and how do they
reach an agent, whatever its host?

## Decision

1. **One skill, `raven`, as one Markdown file**: `skills/raven/SKILL.md`, in the Agent Skills
   format. It covers both ways in (the tools and the command), acting on an answer, sharing and
   taking comments in, and what to do when something is off. It replaces `skills/raven-review`,
   which covered the command only and ran only when called by name.
2. **The file in the repository is the source.** `npx skills add disintegrator/raven` (or a path to
   a checkout) installs it for hosts that keep skills in a folder: the installer looks for
   `skills/<name>/SKILL.md`.
3. **The same file is built into the command.** `packages/cli/src/skill.ts` imports it as text, so
   Bun reads it in place when run from source and puts it inside a compiled binary. There is no
   second copy to keep in step.
4. **`raven mcp` offers it through the MCP Skills extension** (`io.modelcontextprotocol/skills`,
   beta), with the SDK's own implementation: the skill is listed with its name and description,
   and read as the resource `skill://raven/SKILL.md` when a host wants it. The SDK's catalog checks
   the file against the format's rules when the server starts (strictly: a broken skill fails
   there, where a test sees it), and publishes its size and digest, which a host checks on reading.
5. **A host that knows nothing of skills can still read it.** The skill is among the resources the
   server lists, and the server's instructions name it, so an agent that can read a resource can
   read the skill.
6. **One file, no scripts.** Everything the skill asks of an agent is a tool call or a `raven`
   command. A single file is also what makes "the binary carries the skill" exact: nothing is left
   behind in a folder.
7. **The skill grants nothing.** It has no `allowed-tools`: a skill that arrives from a server
   should not come with permissions, and the extension tells hosts to ignore them anyway.

## Checked

- The file against the format: by the SDK's catalog under `strict`, by the skill-creator's
  validator, and by a test of the rules an installer goes by (the folder's name, the name, the
  length of the description).
- Over MCP, through the SDK's client, on the 2025 protocol revisions and on 2026-07-28: listed,
  fetched by its address, read and verified against its published size and digest, and equal to
  the file in the repository word for word; listed as a plain resource too. Once more over real
  standard input and output, and once from a compiled binary started outside the repository.
- `npx skills add <checkout> --list` finds one skill, `raven`. Nothing was installed.
- With agents: see "How it was tried" below.

## How it was tried

By the skill-creator's method: three tasks, each given to an agent once with the skill and once
without, six runs in all. raven needs a person to answer a review, so the runs had a raven of
their own (its own state, settings and background process) and a script standing in for the
reviewer: it sent two comments twelve seconds after a review opened, and approved when asked again.

| Task | The user's message, in short |
|---|---|
| Review, then fix | Get my review of this change. Deal with my comments; commit only once I have approved |
| No answer | Ask me to review this. If I have not answered in a minute and a half, stop and say where things stand |
| Share and import | Save the review as a file for Rae, take in the copy she sent back, and say where that leaves me |

Every assertion held in all six runs: 17 of 17 with the skill, 17 of 17 without. raven's help and
what its commands print were enough for this model to get these right through the command line. So
the cases do not show that the skill is needed. What they show is what it changes:

- With the skill, the agent told the user what it had done about each comment before asking for
  the review again. Without it, only after the approval.
- With the skill, the agent left a reader's unsent comment unread and said that the user reads it
  first. Without it, the agent dug the comment out of a saved copy and quoted it. The skill now
  says why the comment waits, and that reading it out is right when the user asks.
- It took fewer steps: about 14% fewer tokens on average.

Only the command was exercised: the runs had no MCP tools, so the skill's part about the tools is
untried with agents. The times of the runs are not comparable (the agents ran a few at a time).

The runs also found three things in raven itself, fixed with this change:

- The help gave HEAD as the default for `--head`. That holds for `summary` and its kind; `review`,
  `share` and `import` mean the working tree. Agents with and without the skill passed `--head
  WORKTREE` to be safe.
- Doing so would open a second page for the same checkout as soon as a later ask left it out.
  Naming the working tree now says nothing new.
- A review asked for again was described by the size it had when first opened. It is read again.

The runs, their grading and the page for reading them through are not in the repository: they
need the stand-in reviewer, so they are not tests that `claude plugin eval` could run.

## Not built

- Supporting files (references, scripts). The catalog would serve them; the skill does not need
  them yet.
- A way to print or install the skill from the binary alone, for somebody with neither a host that
  takes skills over MCP nor Node for the installer.
- Telling a connected host that the skill changed. It cannot change while a process runs.
