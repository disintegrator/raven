// What the outline lists of a change: its shown files, grouped and in the order they are read, and
// how far the review has come. Plain data in and out, as the other models are.
import type { ChangedFile, DecidedBy, ReviewState, Segment } from '@raven/protocol';

/** Grouped by folder with the largest change first, or laid out by path as a file tree is. */
export type OutlineMode = 'outline' | 'files';

export interface FileGroup {
  /** The folder, with its closing slash: "" for the repository's root. */
  dir: string;
  /** Lines added and removed in it. */
  lines: number;
  files: ChangedFile[];
}

export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
export const isTest = (path: string) => /(_test\.go|\.(test|spec)\.[cm]?[jt]sx?|_test\.py)$/.test(path);

const size = (f: ChangedFile) => f.additions + f.deletions;
/** Code first, then what is neither code nor test, then tests: a test is read after what it tests. */
const rank = (f: ChangedFile) => (isTest(f.path) ? 2 : f.class === 'source' ? 0 : 1);

export function outlineGroups(mode: OutlineMode, files: readonly ChangedFile[]): FileGroup[] {
  const byFolder = new Map<string, ChangedFile[]>();
  for (const f of files) {
    const dir = folderOf(f.path);
    const group = byFolder.get(dir);
    if (group) group.push(f);
    else byFolder.set(dir, [f]);
  }
  const groups = [...byFolder].map(([dir, group]) => ({ dir, lines: group.reduce((n, f) => n + size(f), 0), files: group }));
  if (mode === 'files') {
    for (const g of groups) g.files.sort((a, b) => fileName(a.path).localeCompare(fileName(b.path)));
    return groups.sort((a, b) => a.dir.localeCompare(b.dir));
  }
  for (const g of groups) g.files.sort((a, b) => rank(a) - rank(b) || size(b) - size(a));
  return groups.sort((a, b) => b.lines - a.lines);
}

/** The files in the order the outline lists them: what "the next file" means. */
export const outlineOrder = (groups: readonly FileGroup[]): ChangedFile[] => groups.flatMap((g) => g.files);

export interface Progress {
  /** Changed lines in units marked as viewed, but for those folded away. */
  done: number;
  /** Changed lines to read: every one but those folded away. */
  total: number;
  percent: number;
  /** Changed lines an agent folded away: never counted as read, nor as to be read (decision 0016). */
  folded: number;
}

export function progressOf(segments: readonly Segment[], viewed: ReviewState['viewed'], foldedIn: ReadonlyMap<string, number> = new Map()): Progress {
  let done = 0;
  let total = 0;
  let folded = 0;
  for (const s of segments) {
    const changed = s.additions + s.deletions;
    const away = Math.min(changed, foldedIn.get(s.key) ?? 0);
    folded += away;
    total += changed - away;
    if (viewed[s.key] === 'viewed') done += changed - away;
  }
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0, folded };
}

/** Where a file stands: every unit of it viewed, or some unit changed since it was viewed. */
export function fileProgress(segments: readonly Segment[], viewed: ReviewState['viewed']): { done: boolean; changed: boolean } {
  return {
    done: segments.length > 0 && segments.every((s) => viewed[s.key] === 'viewed'),
    changed: segments.some((s) => viewed[s.key] === 'changed'),
  };
}

/** Segments by the file they are in, each file's in the order given. */
export function segmentsByPath(segments: readonly Segment[]): Map<string, Segment[]> {
  const byPath = new Map<string, Segment[]>();
  for (const s of segments) {
    const list = byPath.get(s.path);
    if (list) list.push(s);
    else byPath.set(s.path, [s]);
  }
  return byPath;
}

/** How a unit reads: tilde names (~package, ~imports, ~file) are labelled by their kind alone. */
export const unitName = (s: Segment) => (s.name.startsWith('~') ? s.name.slice(1) : s.name);
export const unitKind = (s: Segment) => (s.name.startsWith('~') ? '' : s.kind);

/** Why a file is shown or skipped, in words. */
export function decisionInWords(d: DecidedBy): string {
  switch (d.kind) {
    case 'default': return 'Hand-written';
    case 'marker': return `File header: "${d.text}"`;
    case 'lockfile': return 'Lockfile (built-in list)';
    case 'override': return d.value === 'show' ? 'Shown for this review only' : 'Skipped for this review only';
    case 'attribute': {
      const what = d.value === 'set' ? d.attribute : d.value === 'unset' ? `-${d.attribute}` : `${d.attribute}=${d.value}`;
      const scope = { mine: 'yours, this repository', shared: 'shared', global: 'yours, every repository', review: 'this review' }[d.scope];
      return `${what} from ${d.pattern ?? '?'} in ${d.file}${d.line ? `:${d.line}` : ''} (${scope})`;
    }
  }
}
