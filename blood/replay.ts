// Compares `out/raven snapshot` with Git itself over this checkout's last commits:
//   bun blood/replay.ts [how many, 40]
// Each file's counts are Git's, and base with its rows applied is head.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: import.meta.dir, timeout: 120_000, maxBuffer: 1 << 30 }).toString();
const root = run('git', ['rev-parse', '--show-toplevel']).trim();
const lines = (text = '') => (text.endsWith('\n') || !text ? text.slice(0, -1) : text).split('\n').slice(0, text ? undefined : 0);
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };

const commits = run('git', ['rev-list', '--first-parent', '--min-parents=1', '-n', process.argv[2] ?? '40', 'HEAD']).trim().split('\n').filter(Boolean);
let files = 0;
let skipped = 0;
for (const commit of commits) {
  const { change, contents } = JSON.parse(run(join(import.meta.dir, 'out/raven'), ['snapshot', '--repo', root, '--base', `${commit}^`, '--head', commit]));
  const stats = new Map<string, string>();
  const said = run('git', ['diff-tree', '-r', '-M', '-l1000', '--numstat', '-z', '--no-ext-diff', '--no-textconv', `${commit}^`, commit]).split('\0');
  for (let i = 0; i < said.length - 1; ) {
    const [added, deleted, ...rest] = said[i++]!.split('\t');
    const path = rest.join('\t'); // a tab in a path is not quoted with -z
    if (!path) i++; // a rename: its old path, then its new one
    stats.set(path || said[i++]!, `${added} ${deleted}`);
  }
  check(change.files.length === stats.size, `${commit}: ${change.files.length} files, Git has ${stats.size}`);
  for (const f of change.files) {
    files++;
    if (f.skipped) skipped++;
    else check(stats.get(f.path) === `${f.additions} ${f.deletions}`, `${commit} ${f.path}: counts`);
  }
  for (const c of contents) {
    const base = lines(c.base);
    const built: string[] = [];
    let at = 0;
    for (const h of c.hunks) {
      const start = h.base_count ? h.base_start - 1 : h.base_start;
      built.push(...base.slice(at, start));
      at = start;
      for (const row of h.rows) {
        if (row.base) check(row.base === ++at && base[at - 1] === row.text, `${commit} ${c.path}: base line ${row.base}`);
        if (row.head) check(row.head === built.push(row.text), `${commit} ${c.path}: head line ${row.head}`);
      }
    }
    built.push(...base.slice(at));
    check(built.join('\n') === lines(c.head).join('\n'), `${commit} ${c.path}: head`);
  }
}
console.log(`ok: ${commits.length} commits, ${files} files, ${skipped} skipped`);
