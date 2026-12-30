#!/usr/bin/env bun
// raven: drives the review engine from a terminal. Every command takes --json for scripts and tests.
import { parseArgs } from 'node:util';
import { formatBytes, loadSettings, ReviewEngine, tildePath, unsupported } from '@raven/core';
import { version } from './build-info.ts';
import type { ChangedFile, ChangeSetSummary, DecidedBy, LspStatus, NavLoc, NavResult, PreciseAnswer, Segment } from '@raven/protocol';

const HELP = `Usage: raven <command> [options]

Commands
  summary                    What changed, what is shown, and what is skipped and why
  files                      Every changed file with its class and disposition
  segments [--keys]          The review units: one per changed declaration
  rules                      Rules for generated files, strongest scope first
  rules add <pattern> <show|skip> [--global]
  rules remove <line> [--global]
  review [DIRECTORY]         Open the review in a browser and wait for the reviewer's answer. Their
                             comments, or their approval, are printed here and the command ends:
                             this is how an agent asks a person for a review. Options:
                               --tailscale, --no-tailscale   publish the page over your tailnet, for a
                                             browser on another machine (default: web.tailscale in the settings)
                               --open, --no-open   open a browser on this machine (default: when it has one)
                               --wait <minutes>    give up when nobody has answered by then
                               --no-pr             do not ask GitHub for the branch's pull request
                               --json              print { decision, message, comments, review }
                               --no-background     serve the page from this command; it ends with the command
                             Exit code 0 when answered, 3 when not. The page is served by a background
                             process that the command starts: it keeps the page, and the language
                             servers, between commands, and ends when nothing has needed it for a while
  background [status|stop]   How the background process stands and which reviews it has open, or stop it
  share [DIRECTORY] [--out <file>]
                             Save the review as one file to hand to somebody: the change, your comments
                             and your lines of inquiry, with the code they show. It opens in any
                             browser, with no repository and no server, and its reader can comment.
                             Saved where you are, or in Downloads when you are inside the repository
  import <file> [DIRECTORY]  Take the comments a reader wrote in a shared file into your review
  mcp [--wait <minutes>] [--no-tasks]
                             Serve raven to an agent's host over the Model Context Protocol, on standard
                             input and output: tools that open a review and wait for its answer, and
                             the skill that says how to drive raven (skills/raven in the repository).
                             The wait runs in the background where the host takes tasks, and is a call
                             that waits anywhere else: --wait says how long such a call waits, and
                             --no-tasks has every host wait in the call
  host                       Serve the review of this folder to a program that shows it in a window of its
                             own (Pi Roam), on standard input and output. Not for running by hand
  serve [--port 4173]        Open the review in a browser and keep it open, with nobody waiting on it
  nav <path>:<line>[:<col>] <name>
                             Look a name up where it is written: by text search at once, then by the
                             language server for that file (--approx for the text search alone)
  servers [--start]          The language servers this change needs and how each stands; --start starts
                             them and waits until they have read the project
  config                     The settings file, what is wrong in it, and the servers it sets up
  trust [--revoke] [--list]  Allow this repository's own installed tools to be run: a language server
                             in its node_modules or virtual environment. One answer covers every
                             worktree of the repository. --revoke takes it back; --list shows all

Options
  --dir <path>     Repository directory (default: current directory)
  --base <ref>     Review against this branch or commit (default: origin's default branch). When the change
                   builds on another branch, summary lists the other bases it could be reviewed against
  --head <ref>     The change to review, or WORKTREE for uncommitted work. Default: the working tree
                   for review, share and import, which are about what a person looks at; HEAD for
                   summary, files, segments, nav and servers
  --json           Print JSON instead of text
  --timeout <s>    How long nav and servers --start wait for a language server (default: 300)
  --version, -v    Print the release this is
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  // --no-tailscale, --no-open, --no-pr and --no-tasks turn off what the settings, the machine or the host would turn on.
  allowNegative: true,
  options: {
    tailscale: { type: 'boolean' },
    open: { type: 'boolean' },
    pr: { type: 'boolean' },
    tasks: { type: 'boolean' },
    background: { type: 'boolean' },
    out: { type: 'string' },
    wait: { type: 'string' },
    dir: { type: 'string', default: process.cwd() },
    base: { type: 'string' },
    head: { type: 'string' },
    json: { type: 'boolean', default: false },
    keys: { type: 'boolean', default: false },
    global: { type: 'boolean', default: false },
    port: { type: 'string' },
    title: { type: 'string' },
    approx: { type: 'boolean', default: false },
    start: { type: 'boolean', default: false },
    revoke: { type: 'boolean', default: false },
    list: { type: 'boolean', default: false },
    timeout: { type: 'string', default: '300' },
    help: { type: 'boolean', short: 'h', default: false },
    version: { type: 'boolean', short: 'v', default: false },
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

const locLine = (l: NavLoc) => `    ${`${l.path}:${l.line}`.padEnd(48)} ${(l.changed ? 'changed line' : l.inChange ? 'changed file' : 'unchanged').padEnd(13)}${l.generated ? 'generated  ' : ''}${l.text.trim().slice(0, 100)}`;

function navText(r: NavResult): string {
  const lines = [`${r.name}  ${r.precision === 'precise' ? `precise, from ${r.server}` : `approximate, from a text search${r.scope ? ` in ${r.scope}` : ''}`}`];
  if (r.hover?.signature) lines.push(...r.hover.signature.split('\n').map((l) => `  ${l}`));
  if (r.hover?.doc) lines.push(`  ${r.hover.doc.split('\n')[0]}`);
  if (r.outside) {
    lines.push(`  Defined in ${r.outside.module}, ${r.outside.kind === 'std' ? 'a standard library' : 'a dependency'}, outside this repository${r.outside.certain ? '' : ' (probably)'}${r.outside.docs ? `: ${r.outside.docs}` : ''}`);
    if (r.outsideSource) lines.push(`  Source: ${r.outsideSource.label}:${r.outsideSource.line}`, ...r.outsideSource.lines.slice(0, 12).map((l) => `    | ${l}`));
  }
  lines.push(`  Definitions (${r.definitions.length})`, ...r.definitions.slice(0, 10).map(locLine));
  if (r.implementations?.length) lines.push(`  Implementations (${r.implementations.length})`, ...r.implementations.slice(0, 20).map(locLine));
  const changed = r.references.filter((x) => x.changed).length;
  lines.push(`  References (${r.references.length}${r.truncated ? '+' : ''}, ${changed} on changed lines)`, ...r.references.slice(0, 20).map(locLine));
  if (r.references.length > 20) lines.push(`    and ${r.references.length - 20} more`);
  if (r.gaps?.length) lines.push(`  Not answered: ${r.gaps.join('; ')}`);
  return lines.join('\n');
}

function serversText(s: LspStatus): string {
  const lines = [`Settings: ${s.settings.file}${s.settings.exists ? '' : ' (not there: built-in settings are in use)'}`];
  for (const p of s.settings.problems) lines.push(`  problem: ${p}`);
  if (!s.enabled) lines.push('Language servers are turned off.');
  if (s.note) lines.push(s.note);
  if (!s.servers.length) lines.push('No file in this change has a language server set up for it.');
  else {
    lines.push(table([['SERVER', 'STATE', 'FILES', 'FOLDER', 'MEMORY', 'RUNS'], ...s.servers.map((x) => [x.name, x.state, String(x.files), x.folder ?? '', x.memory ? formatBytes(x.memory) : '', [x.product, x.command, x.environment ? `tools from ${x.environment}` : ''].filter(Boolean).join(', ')])]));
    for (const x of s.servers) if (x.note) lines.push(`  ${x.name}: ${x.note}`);
  }
  lines.push(`Memory: ${formatBytes(s.used)} in use${s.budget ? ` of ${formatBytes(s.budget)} allowed` : ', no limit set'}`);
  const offered = [...new Set(s.servers.map((x) => x.own).filter(Boolean))];
  lines.push(s.trust.allowed
    ? `This repository's own tools: allowed${s.trust.by === 'settings' ? ' by trust in the settings' : `, for every worktree of ${s.trust.repository}`}`
    : `This repository's own tools: not allowed${offered.length ? `. It has its own ${offered.join(' and ')}: run "raven trust" here to allow it` : ''}`);
  return lines.join('\n');
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function main() {
  const [command = 'summary', ...rest] = positionals;
  if (values.help) return void process.stdout.write(HELP);
  if (values.version) return void process.stdout.write(`raven ${version}\n`);
  // Said at the door, by every command, rather than by whatever fails first inside.
  const problem = unsupported();
  if (problem) throw new Error(problem);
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
          if (!pattern || (value !== 'show' && value !== 'skip')) throw new Error('Usage: raven rules add <pattern> <show|skip> [--global]');
          const out = await engine.addRule(values.dir!, scope, pattern, value);
          return values.json ? print(out) : console.log(`Added "${pattern} review=${value}" to ${out.file}:${out.line}`);
        }
        if (action === 'remove') {
          const line = Number(args[0]);
          if (!Number.isInteger(line) || line < 1) throw new Error('Usage: raven rules remove <line> [--global]');
          const out = await engine.removeRule(values.dir!, scope, line);
          return values.json ? print(out) : console.log(`Removed line ${line} from ${out.file}`);
        }
        const rules = await engine.rules(values.dir!);
        if (values.json) return print(rules);
        return console.log(rules.length ? table([['SCOPE', 'FILE', 'PATTERN', 'ATTRIBUTE'], ...rules.map((r) => [r.scope, `${r.file}:${r.line}`, r.pattern, `${r.attribute}=${r.value}`])]) : 'No rules.');
      }
      case 'review': {
        const { review } = await import('./review.ts');
        const minutes = values.wait === undefined ? undefined : Number(values.wait);
        if (minutes !== undefined && !(minutes > 0)) throw new Error('--wait takes a number of minutes, like --wait 30');
        process.exitCode = await review({
          dir: rest[0] ?? values.dir!,
          ...(values.base ? { base: values.base } : {}), ...(values.head ? { head: values.head } : {}), ...(values.title ? { title: values.title } : {}),
          ...(values.port ? { port: Number(values.port) } : {}),
          json: values.json!,
          ...(values.tailscale !== undefined ? { tailscale: values.tailscale } : {}),
          ...(values.open !== undefined ? { open: values.open } : {}),
          ...(minutes ? { waitMinutes: minutes } : {}),
          ...(values.pr === false ? { pullRequests: false } : {}),
          ...(values.background === false ? { background: false } : {}),
        });
        return;
      }
      case 'share': {
        const { targetFor } = await import('@raven/core');
        const { shareFile, writeShare } = await import('./share.ts');
        const { isAbsolute, join: joinPath, relative, resolve: resolvePath } = await import('node:path');
        const { existsSync, realpathSync } = await import('node:fs');
        const { homedir, tmpdir } = await import('node:os');
        const t = await targetFor(rest[0] ?? values.dir!, { ...(values.base ? { base: values.base, baseReason: 'the base given with --base' } : {}), ...(values.pr === false ? { pullRequests: false } : {}) });
        // The same review the page and Paseo show: its comments and its canvas are the ones kept with it.
        const s = await engine.open({ dir: t.dir, ...(t.base ? { base: t.base, ...(t.baseReason ? { baseReason: t.baseReason } : {}) } : {}), head: values.head ?? 'WORKTREE', ...(t.reviewId ? { reviewId: t.reviewId } : {}) });
        const file = await shareFile(engine, s.id, { title: values.title ?? t.title, ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}) });
        // A file saved inside the repository would turn up in the change it is about, and in a commit
        // made without looking. So when the command is run in there with no place given, the file
        // goes to the Downloads folder, or failing that among the temporary files; and a place that
        // was given, and is inside, is said to be.
        const real = (dir: string) => { try { return realpathSync(dir); } catch { return dir; } };
        const within = (dir: string) => { const rel = relative(real(t.dir), real(dir)); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };
        const downloads = joinPath(homedir(), 'Downloads');
        const path = values.out ? resolvePath(values.out) : joinPath(!within(process.cwd()) ? process.cwd() : existsSync(downloads) ? downloads : tmpdir(), file.name);
        const inRepository = within(resolvePath(path, '..'));
        await writeShare(path, file.html);
        const { review, canvas } = file.snapshot;
        if (values.json) return print({ file: path, bytes: Buffer.byteLength(file.html), files: s.shown.files, comments: review.comments.length, panes: canvas.panes.length, inRepository });
        const count = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
        console.log([
          `Saved ${tildePath(path)} (${formatBytes(Buffer.byteLength(file.html))}).`,
          `It holds both sides of ${count(s.shown.files, 'shown file')}, ${review.comments.length ? count(review.comments.length, 'comment') : 'no comments'} and ${canvas.panes.length ? `${count(canvas.panes.length, 'side trip')} from ${count(new Set(canvas.panes.map((p) => p.root)).size, 'file')}` : 'no side trips'}.`,
          'That is source code: send the file only to those who may read it. It opens in a browser, and its reader can comment; "raven import <file>" takes their comments into this review.',
          ...(inRepository ? ['The file is inside the repository: it will show in the change as a new file, and be committed with the rest, until it is moved.'] : []),
        ].join('\n'));
        return;
      }
      case 'import': {
        const [from, dir] = rest;
        if (!from) throw new Error('Usage: raven import <file> [DIRECTORY]');
        const { targetFor } = await import('@raven/core');
        const { readShare } = await import('./share.ts');
        const snapshot = await readShare(from);
        const t = await targetFor(dir ?? values.dir!, { ...(values.base ? { base: values.base, baseReason: 'the base given with --base' } : {}), ...(values.pr === false ? { pullRequests: false } : {}) });
        const s = await engine.open({ dir: t.dir, ...(t.base ? { base: t.base, ...(t.baseReason ? { baseReason: t.baseReason } : {}) } : {}), head: values.head ?? 'WORKTREE', ...(t.reviewId ? { reviewId: t.reviewId } : {}) });
        const taken = await engine.takeIn(s.id, snapshot);
        if (values.json) return print(taken);
        const state = await engine.reviewState(s.id);
        const writers = [...new Set(state.comments.filter((c) => c.origin === snapshot.id && !c.sent && c.author && c.author !== state.me).map((c) => c.author!))];
        const count = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
        const took = [...(taken.added ? [count(taken.added, 'new comment')] : []), ...(taken.updated ? [`${count(taken.updated, 'comment')} that changed since you last took ${taken.updated === 1 ? 'it' : 'them'} in`] : [])];
        console.log([
          took.length
            ? `Took in ${took.join(' and ')}${writers.length ? `, from ${writers.join(' and ')}` : ''}. ${taken.added + taken.updated === 1 ? 'It is' : 'They are'} in the review now, not sent yet.`
            : 'There was nothing new in that file: every comment in it is in the review already, or you removed it here.',
          ...(taken.sameChange ? [] : ['The change has moved on since that file was made, so a comment may sit beside other code than it was written about.']),
        ].join('\n'));
        return;
      }
      case 'mcp': {
        const { runMcp } = await import('./mcp.ts');
        const minutes = values.wait === undefined ? undefined : Number(values.wait);
        if (minutes !== undefined && !(minutes > 0)) throw new Error('--wait takes a number of minutes: how long a tool waits for a review\'s answer when a call does not say.');
        return await runMcp({ ...(minutes === undefined ? {} : { waitSeconds: Math.round(minutes * 60) }), ...(values.tasks === false ? { asTasks: false } : {}) });
      }
      case 'host': {
        const { runHost } = await import('./host.ts');
        await runHost({ cwd: values.dir! });
        // Ended here and now: a lookup or a call to GitHub still under way must not keep the program.
        return process.exit(0);
      }
      case 'background': {
        const [action = 'status'] = rest;
        const { ask, logPath } = await import('./background.ts');
        if (action === 'run') {
          // What `raven review` starts, apart from itself. Not for running by hand.
          const { runDaemon } = await import('./daemon.ts');
          await runDaemon();
          return;
        }
        if (action === 'stop') {
          const said = await ask({ op: 'stop' });
          return console.log(said ? 'The background process is stopping, and its language servers with it.' : 'The background process is not running.');
        }
        if (action !== 'status') throw new Error('Usage: raven background [status|stop]');
        const status = await ask({ op: 'status' });
        if (values.json) return print(status ?? { running: false });
        if (status?.event !== 'status') return console.log(`The background process is not running. \`raven review\` starts it. Its last log is in ${tildePath(logPath())}.`);
        const lines = [`Running since ${status.startedAt.slice(0, 16).replace('T', ' ')} UTC, pid ${status.pid}, serving on port ${status.port}${status.published ? `, published at ${status.published}` : ''}`];
        if (status.unpublished) lines.push(status.unpublished);
        if (!status.sessions.length) lines.push('No review is open.');
        else lines.push(table([['REVIEW', 'CHECKOUT', 'COMMAND WAITING', 'PAGE'], ...status.sessions.map((s) => [s.title.slice(0, 40), tildePath(s.dir), s.waiting ? 'yes' : 'no', s.tailnet ?? s.url])]));
        return console.log(lines.join('\n'));
      }
      case 'serve': {
        const { serve } = await import('./serve.ts');
        const server = await serve({ dir: values.dir!, ...(values.base ? { base: values.base } : {}), ...(values.head ? { head: values.head } : {}), ...(values.title ? { title: values.title } : {}), port: Number(values.port ?? 4173), host: '127.0.0.1' });
        console.log(`Review open at ${server.url}  (Ctrl+C to stop)`);
        await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()));
        await server.close();
        return;
      }
      case 'nav': {
        const [where, name] = rest;
        const m = /^(.+?):(\d+)(?::(\d+))?$/.exec(where ?? '');
        if (!m || !name) throw new Error('Usage: raven nav <path>:<line>[:<col>] <name>');
        const from = { path: m[1]!, line: Number(m[2]), ...(m[3] ? { col: Number(m[3]) } : {}) };
        const s = await engine.open(target);
        const approximate = await engine.lookup(s.id, name, from);
        if (!values.json) console.log(navText(approximate));
        if (values.approx) return values.json ? print({ approximate }) : undefined;
        const deadline = Date.now() + Number(values.timeout) * 1000;
        const began = Date.now();
        let precise: PreciseAnswer = await engine.precise(s.id, name, from, 2000);
        let said = '';
        while (precise.status === 'pending' && Date.now() < deadline) {
          const now = `${precise.server ?? 'language server'}: ${precise.note ?? 'working'}`;
          if (now !== said && !values.json) process.stderr.write(`  … ${(said = now)}\n`);
          precise = await engine.precise(s.id, name, from, 5000);
        }
        if (values.json) return print({ approximate, precise, seconds: (Date.now() - began) / 1000 });
        console.log('');
        if (precise.status === 'ready') console.log(`${navText(precise.result!)}\n  (answered in ${((Date.now() - began) / 1000).toFixed(1)} s)`);
        else console.log(precise.status === 'pending' ? `No precise answer within ${values.timeout} s: ${precise.note ?? 'the server is still working'}` : `No precise answer. ${precise.note}`);
        return;
      }
      case 'servers': {
        const s = await engine.open(target);
        let status = await engine.lspStatus(s.id, values.start);
        if (values.start) {
          const deadline = Date.now() + Number(values.timeout) * 1000;
          const working = (x: LspStatus) => x.servers.some((v) => v.state === 'starting' || v.state === 'loading' || v.state === 'idle');
          let said = '';
          // A server reports loading a moment after it starts: look twice before believing it is ready.
          for (let settled = 0; settled < 2 && Date.now() < deadline; ) {
            await sleep(1000);
            status = await engine.lspStatus(s.id);
            settled = working(status) && status.enabled && !status.note ? 0 : settled + 1;
            const now = status.servers.map((v) => `${v.name} ${v.state}${v.note && v.state === 'loading' ? ` (${v.note})` : ''}`).join(', ');
            if (now !== said && !values.json) process.stderr.write(`  … ${(said = now)}\n`);
          }
          // Memory is measured on a timer; give it one more reading before reporting.
          await sleep(5500);
          status = await engine.lspStatus(s.id);
        }
        return values.json ? print(status) : console.log(serversText(status));
      }
      case 'trust': {
        if (values.list) {
          const all = await engine.allowedRepositories();
          if (values.json) return print(all);
          return console.log(all.length ? table([['REPOSITORY', 'ALLOWED'], ...all.map((r) => [r.repository, r.at.slice(0, 10)])]) : "No repository's own tools are allowed.");
        }
        const { repository } = await engine.allowOwnTools(values.dir!, !values.revoke);
        if (values.json) return print({ repository, allowed: !values.revoke });
        return console.log(values.revoke
          ? `${repository}: its own installed tools are no longer run.`
          : `${repository}: its own installed tools may now be run, in every worktree of it. A language server in its node_modules or virtual environment is used when none is on the PATH. Take this back with "raven trust --revoke".`);
      }
      case 'config': {
        const settings = await loadSettings();
        if (values.json) return print(settings);
        const lines = [`Settings file: ${tildePath(settings.file)}${settings.exists ? '' : ' (not there: built-in settings are in use)'}`];
        for (const p of settings.problems) lines.push(`  problem: ${p}`);
        const l = settings.lsp;
        lines.push(
          `Language servers: ${l.enabled ? 'on' : 'off'}`,
          `  memory ${l.memoryBytes ? formatBytes(l.memoryBytes) : 'no limit'}, idle ${l.idleMs ? `${Math.round(l.idleMs / 60_000)} min` : 'never stopped'}, environment ${l.environment}`,
          `  trust: ${l.trust.length ? l.trust.map((t) => tildePath(t)).join(', ') : 'no repository (project tools in node_modules are not run)'}`,
          table([['  SERVER', 'LANGUAGES', 'PROJECT MARKERS', 'COMMANDS', 'FROM'], ...l.servers.map((x) => [`  ${x.name}`, x.languages.join(' '), x.roots.slice(0, 3).join(' ') + (x.roots.length > 3 ? ' …' : ''), x.commands.map((c) => c.join(' ')).join('  |  '), x.source])]),
        );
        const added = Object.entries(settings.languages);
        if (added.length) lines.push(`Languages added: ${added.map(([ending, language]) => `${ending} is ${language}`).join(', ')}`);
        return console.log(lines.join('\n'));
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
  process.stderr.write(`raven: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
