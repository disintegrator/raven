// Checks how changes are cut into units, over the last commits of any checkout:
//   bun blood/engine/replay.ts <raven binary> [checkout, this one] [how many, 60]
// Every changed row is in one unit, by the rule the page goes by, and what each unit counts is what
// it has. It looks at Raven's own output only: `replay.ts` above it compares the rows with Git.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const [raven = 'out/raven', dir = '.', many = '60'] = process.argv.slice(2);
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { timeout: 120_000, maxBuffer: 1 << 30 }).toString();
const git = (...args: string[]) => run('git', ['-C', dir, ...args]).trim();
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
type Lines = { start: number; end: number };

const languages = new Set(['go', 'typescript', 'javascript', 'tsx', 'jsx', 'blood', 'rust', 'python', 'sql', 'markdown']);
const seen = { commits: 0, files: 0, code: 0, split: 0, declarations: 0, whole: new Set<string>() };
for (const commit of git('rev-list', '--first-parent', '--min-parents=1', '-n', many, 'HEAD').split('\n').filter(Boolean)) {
  seen.commits++;
  const { change, contents } = JSON.parse(run(resolve(raven), ['snapshot', '--repo', dir, '--base', `${commit}^`, '--head', commit]));
  const byPath = new Map<string, any>(contents.map((c: any) => [c.path, c]));
  const keys = new Set<string>();
  for (const f of change.files) {
    const at = `${commit} ${f.path}`;
    seen.files++;
    check(f.units.length > 0, `${at}: no unit`);
    for (const u of f.units) check(keys.size !== keys.add(u.key).size, `${at}: ${u.key} twice`);
    const c = byPath.get(f.path);
    if (!c) continue;
    const declarations = f.units.filter((u: any) => u.kind === 'declaration');
    if (languages.has(f.language) && c.hunks.length) {
      seen.declarations += declarations.length;
      seen.code++;
      if (declarations.length) seen.split++;
      else seen.whole.add(at);
    }
    for (const side of ['base', 'head'] as const) {
      const ranges: Lines[] = declarations.flatMap((u: any) => (u[side] ? [u[side]] : [])).sort((a: Lines, b: Lines) => a.start - b.start);
      ranges.forEach((r, i) => check(r.start <= r.end && (!i || ranges[i - 1]!.end < r.start), `${at}: ${side} ranges meet at ${r.start}`));
    }
    const counts = new Map<string, [number, number]>(f.units.map((u: any) => [u.key, [0, 0]]));
    for (const row of c.hunks.flatMap((h: any) => h.rows)) {
      if (row.kind === 'context') continue;
      const side = row.kind === 'add' ? 'head' : 'base';
      const unit = declarations.find((u: any) => u[side] && row[side] >= u[side].start && row[side] <= u[side].end) ?? f.units.find((u: any) => u.kind === 'rest');
      check(!!unit, `${at}: ${side} line ${row[side]} is in no unit`);
      counts.get(unit.key)![side === 'head' ? 0 : 1]++;
    }
    for (const u of f.units) check(`${u.additions} ${u.deletions}` === counts.get(u.key)!.join(' '), `${at}: ${u.key} says ${u.additions} ${u.deletions}, has ${counts.get(u.key)}`);
  }
}
console.log(`ok: ${seen.commits} commits, ${seen.files} files; ${seen.split} of ${seen.code} files in supported languages split into ${seen.declarations} declarations`);
if (process.env.WHOLE) for (const w of seen.whole) console.log(`whole: ${w}`);
