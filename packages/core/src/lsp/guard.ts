// How much memory language servers hold. A server's cost is its own process and everything it started
// (gopls runs the go command; a launcher script may start the real server), so memory is summed over
// the process tree.
import { execFile } from 'node:child_process';

/** One row of the process table. */
export interface ProcessRow {
  pid: number;
  parent: number;
  /** Resident memory, in bytes. */
  rss: number;
}

/** The process table through ps, which Linux, macOS and the BSDs share. Empty where there is no ps (Windows). */
export function processTable(): Promise<ProcessRow[]> {
  if (process.platform === 'win32') return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile('ps', ['-A', '-o', 'pid=,ppid=,rss='], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([]);
      const rows: ProcessRow[] = [];
      for (const line of stdout.split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
        // ps reports resident memory in kibibytes.
        if (m) rows.push({ pid: Number(m[1]), parent: Number(m[2]), rss: Number(m[3]) * 1024 });
      }
      resolve(rows);
    });
  });
}

/** Resident memory of each given process with everything under it, in bytes. A process that is gone has none. */
export function treeMemory(rows: ProcessRow[], pids: number[]): Map<number, number> {
  const children = new Map<number, ProcessRow[]>();
  const byPid = new Map<number, ProcessRow>();
  for (const row of rows) {
    byPid.set(row.pid, row);
    let list = children.get(row.parent);
    if (!list) children.set(row.parent, (list = []));
    list.push(row);
  }
  const out = new Map<number, number>();
  for (const pid of pids) {
    let total = 0;
    const seen = new Set<number>();
    const stack = byPid.has(pid) ? [byPid.get(pid)!] : [];
    while (stack.length) {
      const row = stack.pop()!;
      if (seen.has(row.pid)) continue;
      seen.add(row.pid);
      total += row.rss;
      stack.push(...(children.get(row.pid) ?? []));
    }
    out.set(pid, total);
  }
  return out;
}
