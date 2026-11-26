---
name: raven-review
description: Ask the user to review a checkout in raven's browser review, wait for their answer, then act on the comments that come back.
allowed-tools: Bash(raven:*)
disable-model-invocation: true
---

# Raven review

`raven review` opens a review of a checkout in the user's browser and waits for their answer.
Arguments given to this skill pass through to it: one directory (default: the current one),
`--base <ref>`, `--head <ref>`, `--tailscale` or `--no-tailscale`.

## Ask

1. Run `raven review $ARGUMENTS` with the Bash tool in the background (`run_in_background: true`,
   `timeout: 7200000`). A person may take a long time, and a foreground call would be cut off.
2. Read the command's output as soon as it says "Waiting for an answer". It names the page. Give
   the user the link marked "on your tailnet" when there is one, else the one marked "on this
   machine", and say that the review is waiting for them there. Do not open the link yourself, and
   do not answer the review.
3. Wait for the command to end.

## Act on the answer

What the command prints on standard output is the user's answer.

- **Comments** (exit code 0, Markdown that starts "Review comments on"): address each comment in
  this conversation, and say what you did about each. The user asks for another review when they
  want one.
- **"The reviewer approved this change with no comments."** (exit code 0): say that the review
  passed, and carry on.
- **No answer** (exit code 3): the user has not answered yet. That is not approval, so do not start
  work on the strength of it. Tell them the page is still open at the link, and run the command
  again when they ask: if they answered meanwhile, it returns at once with their answer.

If the command does not start, show what it said. `raven background` says whether the process that
serves the pages is running, and which reviews are open.
