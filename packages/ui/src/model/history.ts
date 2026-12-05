// The history of the code a change touches, as plain data: which commit last changed each line the
// change keeps or removes, how that reads beside the line, what is said above a run of removed lines
// about where it came from, and how a commit and its age are named.
import type { CommitBrief, FileBlame } from '@raven/protocol';
import type { CodeItem } from './code.ts';
import type { ShownRow } from './rows.ts';

const DAY = 86_400;
const nowSeconds = () => Date.now() / 1000;
const ageDays = (time: number, now: number) => (now - time) / DAY;

/** How long ago a commit was written, in words: "today", "3 days ago", "5 weeks ago", "2 years ago". */
export function ago(time: number, now = nowSeconds()): string {
  const d = Math.floor(ageDays(time, now));
  if (d < 1) return 'today';
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  if (d < 63) return `${Math.round(d / 7)} weeks ago`;
  if (d < 365) return `${Math.round(d / 30.4)} months ago`;
  const y = Math.round(d / 365);
  return `${y} year${y === 1 ? '' : 's'} ago`;
}

/** Four steps of age for the history lane: two weeks, three months, a year, older. The newer, the brighter its edge. */
export type Age = 1 | 2 | 3 | 4;
export function ageOf(time: number, now = nowSeconds()): Age {
  const d = ageDays(time, now);
  return d < 14 ? 1 : d < 90 ? 2 : d < 365 ? 3 : 4;
}

/** The day a commit was written: "2026-01-02". */
export const dateOf = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

/** How a commit is named in the review: its pull request, else its short sha. */
export const commitName = (c: { pr?: number; sha: string }) => (c.pr ? `#${c.pr}` : c.sha.slice(0, 7));

/** A subject for a sentence, without a conventional commit prefix: "feat(x): add y" reads "add y". */
export const plainSubject = (s: string) => s.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '');

/** Two messages that say the same, whatever their line endings and the space around them. */
export const sameText = (a: string, b: string) => a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

/** "1 line", "14 lines". */
const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`;

/** The history lane beside one line: the commit that last changed it, and what the lane says. */
export interface LaneCell {
  sha: string;
  /** The commit's name, written where the commit changes from the line above; empty below it, where the edge carries it. */
  text: string;
  /** The commit's name, for a pane opened on it. */
  name: string;
  /** "#5922, 3 months ago: add a boundary", for the pointer. */
  title: string;
  age: Age;
}

/** The commit that last changed each line, by its number at the merge base. */
export function shaAt(blame: FileBlame): Map<number, string> {
  const at = new Map<number, string>();
  for (const r of blame.runs) for (let n = r.start; n <= r.end; n++) at.set(n, r.sha);
  return at;
}

/**
 * The lane beside each line shown that was there at the merge base, by its old number. A commit is
 * named on the first line of each run of lines it last changed, as they are shown.
 */
export function laneCells(rows: readonly ShownRow[], blame: FileBlame, now = nowSeconds()): Map<number, LaneCell> {
  const at = shaAt(blame);
  const cells = new Map<number, LaneCell>();
  let named = '';
  for (const row of rows) {
    if (row.kind !== 'line' || row.oldLine === undefined) continue;
    const sha = at.get(row.oldLine);
    const c = sha ? blame.commits[sha] : undefined;
    if (!sha || !c) continue;
    const name = commitName(c);
    cells.set(row.oldLine, { sha, text: sha === named ? '' : name, name, title: `${name}, ${ago(c.time, now)}: ${c.subject}`, age: ageOf(c.time, now) });
    named = sha;
  }
  return cells;
}

/** A piece of what is said of a run of removed lines: words, or a commit to open. */
export type OriginPiece = string | { sha: string; name: string };

/**
 * Above each run of removed lines, the commits that wrote it: "These removed lines were added in
 * #5922 (14 lines, 3 months ago: add a boundary) and #5923 (2 lines)." A commit already described
 * higher up in the file is only named again: "This removed line was also added in #5922." A run
 * ends at anything that is not a removed line of known history.
 */
export function withOrigins(items: readonly CodeItem[], blame: FileBlame, now = nowSeconds()): CodeItem[] {
  const at = shaAt(blame);
  const described = new Set<string>();
  const out: CodeItem[] = [];
  let run: string[] = [];
  let first = -1;
  const end = () => {
    if (run.length) out.splice(first, 0, { kind: 'origin', key: `origin:${out[first]!.key}`, pieces: originOf(run, blame.commits, described, now) });
    run = [];
  };
  for (const item of items) {
    const sha = item.kind === 'line' && item.row.type === 'remove' && item.row.oldLine !== undefined ? at.get(item.row.oldLine) : undefined;
    if (!sha || !blame.commits[sha]) end();
    else {
      if (!run.length) first = out.length;
      run.push(sha);
    }
    out.push(item);
  }
  end();
  return out;
}

function originOf(shas: readonly string[], commits: Record<string, CommitBrief>, described: Set<string>, now: number): OriginPiece[] {
  const counts = new Map<string, number>();
  for (const s of shas) counts.set(s, (counts.get(s) ?? 0) + 1);
  const ranked = [...counts].sort((x, y) => y[1] - x[1]);
  const link = (sha: string): OriginPiece => ({ sha, name: commitName(commits[sha]!) });
  const lead = shas.length === 1 ? 'This removed line was' : 'These removed lines were';
  const known = ranked.every(([sha]) => described.has(sha));
  for (const [sha] of ranked) described.add(sha);
  if (known) {
    const names = ranked.slice(0, 3).flatMap(([sha], i, all): OriginPiece[] => [i === 0 ? '' : i === all.length - 1 ? ' and ' : ', ', link(sha)]);
    return [`${lead} also added in `, ...names, ranked.length > 3 ? ` and ${ranked.length - 3} more` : '', '.'].filter((p) => p !== '');
  }
  const [topSha, topCount] = ranked[0]!;
  const top = commits[topSha]!;
  const pieces: OriginPiece[] = [`${lead} added in `, link(topSha)];
  pieces.push(ranked.length > 1 ? ` (${lines(topCount)}, ${ago(top.time, now)}: ${plainSubject(top.subject)})` : `, ${ago(top.time, now)}: ${plainSubject(top.subject)}`);
  const more = ranked.slice(1, 3);
  more.forEach(([sha, n], i) => pieces.push(i === more.length - 1 && ranked.length <= 3 ? ' and ' : ', ', link(sha), ` (${lines(n)})`));
  if (ranked.length > 3) pieces.push(` and ${ranked.length - 3} more commits`);
  pieces.push('.');
  return pieces;
}

/** "3 changes before this review", "40+ changes before this review". */
export const changesInWords = (n: number, truncated: boolean) => `${n}${truncated ? '+' : ''} change${n === 1 ? '' : 's'} before this review`;

/** How a line of a commit's diff is drawn: a hunk's header, an added line, a removed one, or one around them. */
export const diffLineKind = (l: string): 'hunk' | 'add' | 'remove' | 'context' => (l.startsWith('@@') ? 'hunk' : l[0] === '+' ? 'add' : l[0] === '-' ? 'remove' : 'context');
