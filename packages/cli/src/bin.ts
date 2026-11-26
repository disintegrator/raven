#!/usr/bin/env node
// paseo-review: drives the review engine from a terminal. Every command takes --json for scripts and tests.
import { parseArgs } from 'node:util';
import { ReviewEngine } from '@paseo-review/core';
import type { ChangedFile, ChangeSetSummary, DecidedBy, Segment } from '@paseo-review/protocol';

const HELP = `Usage: paseo-review <command> [options]

Commands
  summary                    What changed, what is shown, and what is skipped and why
  files                      Every changed file with its class and disposition
  segments [--keys]          The review units: one per changed declaration
  rules                      Rules for generated files, strongest scope first
  rules add <pattern> <show|skip> [--global]
  rules remove <line> [--global]
  serve [--port 4173]        Open the review in a browser (the same app Paseo shows)

Options
  --dir <path>     Repository directory (default: current directory)
  --base <ref>     Review against this branch or commit (default: origin's default branch). When the change
                   builds on another branch, summary lists the other bases it could be reviewed against
  --head <ref>     The change to review, or WORKTREE for uncommitted work (default: HEAD)
  --json           Print JSON instead of text
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string', default: process.cwd() },
    base: { type: 'string' },
    head: { type: 'string' },
    json: { type: 'boolean', default: false },
    keys: { type: 'boolean', default: false },
    global: { type: 'boolean', default: false },
    port: { type: 'string', default: '4173' },
    title: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const fmt = (n: number) => n.toLocaleString('en-US');
const short = (sha: string) => sha.slice(0, 10);
const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

export function describe(d: DecidedBy): string {
  switch (d.kind) {
    case 'default': return 'hand-written';
    case 'marker': return `header: ${d.text}`;
    case 'lockfile': return 'lockfile';
    case 'override': return `${d.value} for this review only`;
    case 'attribute': {
      const what = d.value === 'set' || d.value === 'unset' ? `${d.value === 'unset' ? '-' : ''}${d.attribute}` : `${d.attribute}=${d.value}`;
      const where = d.line ? `${d.file}:${d.line}` : d.file;
      return `${what} (${d.pattern ?? '?'} in ${where}, ${d.scope})`;
    }
  }
}

function table(rows: string[][]): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)));
  return rows.map((r) => r.map((cell, i) => (i === r.length - 1 ? cell : cell.padEnd(widths[i]!))).join('  ')).join('\n');
}

function summaryText(s: ChangeSetSummary): string {
  const skipped = s.files.filter((f) => f.disposition === 'skipped');
  const shownGenerated = s.files.filter((f) => f.disposition === 'shown' && f.generated);
  const lines = [
    ...(s.baseNote ? [`Note: ${s.baseNote}`] : []),
    `${s.worktree ? 'Working tree' : s.head} against ${s.baseRef}: ${short(s.mergeBase)}..${s.worktree ? 'worktree' : short(s.headSha)}`,
    `${fmt(s.total.files)} files  +${fmt(s.total.additions)} -${fmt(s.total.deletions)}`,
    `Shown:   ${fmt(s.shown.files)} files  +${fmt(s.shown.additions)} -${fmt(s.shown.deletions)}`,
    `Skipped: ${fmt(s.skipped.files)} files  +${fmt(s.skipped.additions)} -${fmt(s.skipped.deletions)}`,
  ];
  const current = s.baseOptions.find((o) => o.current);
  const others = s.baseOptions.filter((o) => !o.current);
  if (current && others.length) {
    lines.push('', `Base: ${current.ref}, ${current.why}${current.onDefault ? '' : ', not in the default branch yet'}. Other bases (use --base):`);
    lines.push(table(others.map((o) => [`  ${o.ref}`, o.why, `${fmt(o.total.files)} files`, `+${fmt(o.total.additions)} -${fmt(o.total.deletions)}`])));
  }
  if (skipped.length) lines.push('', 'Skipped, and why', table(skipped.map((f) => [`  ${f.path}`, `+${f.additions}`, describe(f.decidedBy)])));
  if (shownGenerated.length) lines.push('', 'Generated, but shown by a rule', table(shownGenerated.map((f) => [`  ${f.path}`, describe(f.decidedBy)])));
  if (s.rulesDelta.length) {
    lines.push('', 'This change edits .gitattributes. Its edits do not apply to its own review; they would change:');
    lines.push(table(s.rulesDelta.map((d) => [`  ${d.path}`, `${d.current} -> ${d.withChange}`])));
  }
  return lines.join('\n');
}

function filesText(files: ChangedFile[]): string {
  return table([
    ['STATUS', 'PATH', '+', '-', 'CLASS', 'REVIEW', 'WHY'],
    ...files.map((f) => [f.status, f.path, String(f.additions), String(f.deletions), f.class, f.disposition, describe(f.decidedBy)]),
  ]);
}

function segmentsText(segments: Segment[], keys: boolean): string {
  if (keys) return segments.map((s) => `${s.key}  +${s.additions} -${s.deletions}  ${s.fingerprint}`).join('\n');
  const byFile = new Map<string, Segment[]>();
  for (const s of segments) (byFile.get(s.path) ?? byFile.set(s.path, []).get(s.path)!).push(s);
  const sizes = segments.map((s) => s.additions + s.deletions).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
  return [
    `${fmt(segments.length)} segments in ${fmt(byFile.size)} files, median ${median} changed lines`,
    '',
    table([...byFile].map(([path, list]) => [`  ${path}`, String(list.length), list.slice(0, 4).map((s) => s.name).join(', ') + (list.length > 4 ? ', …' : '')])),
  ].join('\n');
}

async function main() {
  const [command = 'summary', ...rest] = positionals;
  if (values.help) return void process.stdout.write(HELP);
  const engine = new ReviewEngine();
  try {
    const target = { dir: values.dir!, ...(values.base ? { base: values.base, baseReason: 'the base given with --base' } : {}), ...(values.head ? { head: values.head } : {}) };
    switch (command) {
      case 'summary': {
        const s = await engine.open(target);
        return values.json ? print(s) : console.log(summaryText(s));
      }
      case 'files': {
        const s = await engine.open(target);
        return values.json ? print(s.files) : console.log(filesText(s.files));
      }
      case 'segments': {
        const s = await engine.open(target);
        const segments = engine.segments(s.id);
        return values.json ? print(segments) : console.log(segmentsText(segments, values.keys!));
      }
      case 'rules': {
        const scope = values.global ? 'global' : 'mine';
        const [action, ...args] = rest;
        if (action === 'add') {
          const [pattern, value] = args;
          if (!pattern || (value !== 'show' && value !== 'skip')) throw new Error('Usage: paseo-review rules add <pattern> <show|skip> [--global]');
          const out = await engine.addRule(values.dir!, scope, pattern, value);
          return values.json ? print(out) : console.log(`Added "${pattern} review=${value}" to ${out.file}:${out.line}`);
        }
        if (action === 'remove') {
          const line = Number(args[0]);
          if (!Number.isInteger(line) || line < 1) throw new Error('Usage: paseo-review rules remove <line> [--global]');
          const out = await engine.removeRule(values.dir!, scope, line);
          return values.json ? print(out) : console.log(`Removed line ${line} from ${out.file}`);
        }
        const rules = await engine.rules(values.dir!);
        if (values.json) return print(rules);
        return console.log(rules.length ? table([['SCOPE', 'FILE', 'PATTERN', 'ATTRIBUTE'], ...rules.map((r) => [r.scope, `${r.file}:${r.line}`, r.pattern, `${r.attribute}=${r.value}`])]) : 'No rules.');
      }
      case 'serve': {
        const { serve } = await import('./serve.ts');
        const server = await serve({ dir: values.dir!, ...(values.base ? { base: values.base } : {}), ...(values.head ? { head: values.head } : {}), ...(values.title ? { title: values.title } : {}), port: Number(values.port), host: '127.0.0.1' });
        console.log(`Review open at ${server.url}  (Ctrl+C to stop)`);
        await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()));
        await server.close();
        return;
      }
      default:
        process.stderr.write(HELP);
        process.exitCode = 2;
    }
  } finally {
    await engine.dispose();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`paseo-review: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
