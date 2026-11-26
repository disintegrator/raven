# 0003 Language-server cost on a large repository

Status: decided, 2026-11-26. Spike M0 (c). The broker is built (0006), which replaces two points
below: servers are capped by a memory budget, not at two, and the default is 16 GiB, not 12.

## Question

What does `gopls` cost on a repository the size of gram, and does `GOMEMLIMIT` bound it?

## Method

`spikes/m0c-gopls/measure.sh` runs the gopls CLI against a throwaway clone of gram at 9b16c1d3b9
(one Go module, 9.6k Go files, 4.2M lines). Each CLI call starts a fresh server, so "warm" means a
warm on-disk cache only, not a warm process. Raw numbers: `spikes/m0c-gopls/results.txt`.

| Query | Time | Peak RSS |
|---|---|---|
| Cold disk cache, implementations of `NodeRuntime` | 34.1 s | 10.9 GiB |
| Warm disk cache, same query | 12.3 s | 5.8 GiB |
| Warm, references to `Node` | 5.0 s | 1.1 GiB |
| Warm, implementations of `NetworkIngressProvisioner` (14 results) | 10.9 s | 5.3 GiB |
| Warm, definition of `GetActiveIngressesByDNSName` | 3.1 s | 0.8 GiB |
| Cold, `GOMEMLIMIT=4GiB` | 54.3 s | 7.1 GiB |
| Cold, `GOMEMLIMIT=2GiB` | 53.8 s | 7.1 GiB |

gopls v0.24.0, go 1.27.4, 10 cores, 58 GiB RAM. The disk cache grows to 410 MB.

## Findings

1. Implementations are the expensive query: they need type information for the whole workspace,
   5 to 11 GiB here. References and definitions cost about 1 GiB.
2. `GOMEMLIMIT` is a soft target. A 2 GiB limit still peaked at 7.1 GiB and ran 60% slower. It does
   not bound memory.
3. A cold first answer takes 30 s or more, beyond Paseo's 30 s RPC limit.

## Decision

- Keep one long-lived server per active worktree and at most two alive. Never start one per query.
- Guard memory at the process level: sample RSS and stop the least recently used server above a
  configurable ceiling (default 12 GiB in total). Do not rely on `GOMEMLIMIT`.
- Answer every lookup from `git grep` and the declaration outline first, labelled approximate.
  Send the precise answer later over the subscription. This is required, not an optimisation.
- Start the server when a review opens (prewarm), not on the first click.
- Later, if this is still too heavy: a precomputed SCIP index (scip-go) per commit is the fallback
  for implementations, which are the costly query.
