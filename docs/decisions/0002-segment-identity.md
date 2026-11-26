# 0002 Segment identity across an agent's pushes

Status: decided, 2026-11-26. Spike M0 (b).

## Question

A segment is one changed declaration. Viewed marks, comments and guide steps point at segments. When an
agent pushes again, do those pointers survive? Is a readable key plus a content fingerprint better than
a content hash alone?

## Method

`spikes/m0b-replay/replay.ts` replays all 71 commits of gram#8377 (1343e575e4..a3f264a374) as review
passes, opening base..commit each time with the real engine, and classifies what happens to every
segment of one pass in the next. Run time 58 s. Raw output: `spikes/m0b-replay/results.txt`, per-pass
rows in `results.json`.

| Outcome between consecutive passes | Count | Share |
|---|---|---|
| Stayed: same key, same fingerprint | 34,575 | 98.4% |
| Changed: same key, new fingerprint | 510 | 1.5% |
| Moved: key gone, same fingerprint under a new key | 0 | 0% |
| Renamed: matched by text similarity of 0.5 or more | 7 | 0.02% |
| Orphaned | 41 | 0.1% |

Across the PR's life, 693 new keys appeared as the agent added code. The final pass has 806 segments.

## Findings

1. Keys are very stable. With key matching, comments survive 99.9% of carry-overs. With a content
   hash as the identity, every edited declaration would orphan its comments: 510 more lost anchors.
2. Viewed marks need the fingerprint. 1.5% of carry-overs changed under the same key; those must come
   back as "changed since you viewed it", not stay ticked.
3. The 41 orphans are real deletions, not identity failures: `HasState` removed, operator teardown
   helpers removed in a refactor, and similar. The right behaviour is "outdated", showing the quoted
   code, as GitHub does.
4. Similarity matching is marginal and risky. Of 7 matches, `ValidateDesired -> validateDesired` and
   the constant-group growths are right, but `(*certificateTracker).stopped -> acquire` (0.56) is wrong:
   short methods share boilerplate lines.
5. Moves across files never happened in this PR. Fingerprint matching is cheap, so it stays.

## Decision

- Identity is the key (`path#name`, with ~2 for repeats). Comments and guide steps hold keys.
- Viewed state holds key, fingerprint and the text seen. A changed fingerprint shows the declaration
  as "changed since you viewed it", with a diff from what was seen.
- Matching order on a new pass: key, then fingerprint elsewhere (moves), then nothing automatic.
- Similarity is only a suggestion on an outdated comment ("this may now be X"), with a threshold of 0.7
  and the same kind. It never re-anchors silently.
- Keys are safe to persist. The review store can be built on them now.
