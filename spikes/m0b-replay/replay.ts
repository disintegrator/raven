// M0 spike (b): how stable are segment identities while an agent keeps pushing?
// Replays every commit of a pull request as a review pass (base..commit) and classifies what happens to
// each segment of one pass in the next:
//   stayed   same key, same fingerprint      -> viewed mark and comments survive untouched
//   changed  same key, new fingerprint       -> comments survive; "viewed" must come back for a look
//   moved    key gone, fingerprint elsewhere -> both survive if matched by fingerprint
//   renamed  key gone, a new key in the same file and kind with similar text -> needs similarity matching
//   orphaned none of the above               -> state is lost
// Usage: node spikes/m0b-replay/replay.ts <repo> <base> <head-ref> [--json out.json]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { ReviewEngine } from '@paseo-review/core';
import type { Segment } from '@paseo-review/protocol';

const [repo, base, head] = process.argv.slice(2);
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : undefined;
if (!repo || !base || !head) throw new Error('usage: replay.ts <repo> <base> <head-ref> [--json out.json]');

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
const commits = git('rev-list', '--reverse', `${base}..${head}`).trim().split('\n');
const subject = (sha: string) => git('log', '-1', '--format=%s', sha).trim();

/** Head-side text of a segment, for similarity: read from the commit itself. */
const textCache = new Map<string, string[]>();
function lines(commit: string, path: string): string[] {
  const key = `${commit}:${path}`;
  if (!textCache.has(key)) {
    try {
      textCache.set(key, git('show', key).split('\n'));
    } catch {
      textCache.set(key, []);
    }
  }
  return textCache.get(key)!;
}
const body = (commit: string, s: Segment) => (s.head ? lines(commit, s.path).slice(s.head[0] - 1, s.head[1]) : []);
function similarity(a: string[], b: string[]): number {
  const A = new Set(a.map((l) => l.trim()).filter(Boolean));
  const B = new Set(b.map((l) => l.trim()).filter(Boolean));
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const l of A) if (B.has(l)) shared++;
  return shared / Math.max(A.size, B.size);
}

const engine = new ReviewEngine();
type Pass = { commit: string; segments: Map<string, Segment> };
const passes: Pass[] = [];
for (const commit of commits) {
  const summary = await engine.open({ dir: repo, base, head: commit });
  passes.push({ commit, segments: new Map(engine.segments(summary.id).map((s) => [s.key, s])) });
}
await engine.dispose();

const totals = { stayed: 0, changed: 0, moved: 0, renamed: 0, orphaned: 0, added: 0 };
const rows: Array<Record<string, unknown>> = [];
const orphanExamples: string[] = [];
const renameExamples: string[] = [];
for (let i = 1; i < passes.length; i++) {
  const prev = passes[i - 1]!;
  const next = passes[i]!;
  const nextByPrint = new Map<string, Segment>();
  for (const s of next.segments.values()) nextByPrint.set(s.fingerprint, s);
  const unclaimed = new Set([...next.segments.keys()].filter((k) => !prev.segments.has(k)));
  const row = { stayed: 0, changed: 0, moved: 0, renamed: 0, orphaned: 0, added: unclaimed.size };
  for (const s of prev.segments.values()) {
    const same = next.segments.get(s.key);
    if (same) {
      row[same.fingerprint === s.fingerprint ? 'stayed' : 'changed']++;
      continue;
    }
    const moved = nextByPrint.get(s.fingerprint);
    if (moved && unclaimed.has(moved.key)) {
      row.moved++;
      unclaimed.delete(moved.key);
      continue;
    }
    // Similarity pass: a new key in the same file and kind whose text is mostly the same.
    let best: { key: string; score: number } | undefined;
    for (const key of unclaimed) {
      const candidate = next.segments.get(key)!;
      if (candidate.path !== s.path || candidate.kind !== s.kind) continue;
      const score = similarity(body(prev.commit, s), body(next.commit, candidate));
      if (score >= 0.5 && (!best || score > best.score)) best = { key, score };
    }
    if (best) {
      row.renamed++;
      unclaimed.delete(best.key);
      if (renameExamples.length < 12) renameExamples.push(`${s.key.replace(/^server\/internal\//, '')}  ->  ${best.key.replace(/^.*#/, '#')}  (${best.score.toFixed(2)})`);
      continue;
    }
    row.orphaned++;
    if (orphanExamples.length < 12) orphanExamples.push(`${s.key.replace(/^server\/internal\//, '')}  (at ${next.commit.slice(0, 8)}: ${subject(next.commit).slice(0, 60)})`);
  }
  row.added = unclaimed.size;
  for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] += row[k];
  rows.push({ commit: next.commit.slice(0, 8), subject: subject(next.commit), segments: next.segments.size, ...row });
}

const carried = totals.stayed + totals.changed + totals.moved + totals.renamed + totals.orphaned;
const pct = (n: number) => `${((n / carried) * 100).toFixed(1)}%`;
console.log(`${commits.length} passes over ${base}..${head}; ${carried} segment carry-overs between consecutive passes`);
console.log(`final pass: ${passes.at(-1)!.segments.size} segments`);
for (const k of ['stayed', 'changed', 'moved', 'renamed', 'orphaned'] as const) console.log(`${k.padEnd(9)} ${String(totals[k]).padStart(6)}  ${pct(totals[k])}`);
console.log(`new keys appearing across passes: ${totals.added}`);
console.log('\nComments survive (key, fingerprint or similarity):', pct(totals.stayed + totals.changed + totals.moved + totals.renamed));
console.log('Viewed marks survive untouched (stayed or moved):', pct(totals.stayed + totals.moved));
console.log('With a content-hash id instead of a key, comments would survive only:', pct(totals.stayed + totals.moved));
console.log('\nRenames found by similarity (examples):');
renameExamples.forEach((r) => console.log(`  ${r}`));
console.log('\nOrphans (examples):');
orphanExamples.forEach((o) => console.log(`  ${o}`));
const worst = [...rows].sort((a, b) => (b.orphaned as number) - (a.orphaned as number)).slice(0, 5);
console.log('\nPasses with the most orphans:');
worst.forEach((r) => console.log(`  ${r.commit} orphaned ${r.orphaned}, changed ${r.changed}: ${String(r.subject).slice(0, 70)}`));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ totals, rows }, null, 2));
