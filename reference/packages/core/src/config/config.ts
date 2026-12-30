// The tool's settings: a TOML file in the person's own configuration folder (paths.ts). It decides
// which language server runs for which files. A repository under review cannot change it, so a pull
// request can never name a program to run.
//
// A file with mistakes still loads: each mistake is reported in `problems` and the built-in value is
// used for that setting, so a typo never takes a review down.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { isAbsolute, posix } from 'node:path';
import { parse, TomlError } from 'smol-toml';
import { languageOf } from '../triage/classify.ts';
import { configFile, expandHome, type PathInputs } from './paths.ts';

/** One row of the server table: which files it serves, how its project is found, what to run. */
export interface ServerSpec {
  /** The row's name: "go" in [lsp.servers.go]. */
  name: string;
  /** Languages it serves, by the names in the language table: "go", "typescript", "tsx". */
  languages: string[];
  /**
   * Files that mark a project folder. For each name in order, the nearest folder that has it, from
   * the file up to the repository root, is the project; with none found it is the repository root.
   */
  roots: string[];
  /** Commands to try, in order: the first one that is installed and starts is used. */
  commands: string[][];
  /** Sent to the server when it starts (LSP initializationOptions). */
  options?: Record<string, unknown>;
  /** Given to the server when it asks for its settings (LSP workspace/configuration), by section. */
  settings?: Record<string, unknown>;
  /** Extra environment variables for the server. */
  env?: Record<string, string>;
  /** Where the row comes from, for status views. */
  source: 'built-in' | 'settings' | 'built-in, changed in settings';
}

export interface LspSettings {
  enabled: boolean;
  /** Memory all servers may use together, in bytes; 0 for no limit. */
  memoryBytes: number;
  /** A server nobody has asked anything for this long is stopped; 0 to never stop one for that. */
  idleMs: number;
  /** How a project's tool versions and variables are read: mise, when it is installed, or not at all. */
  environment: 'auto' | 'mise' | 'none';
  /** Folders: a repository in or under one may have its own installed tools run (node_modules/.bin). */
  trust: string[];
  servers: ServerSpec[];
}

/** For the review opened in a browser by the command line (raven review, raven serve). */
export interface WebSettings {
  /** Publish the page over the person's tailnet with `tailscale serve`, for a browser on another machine. */
  tailscale: boolean;
  /** The port the background process serves reviews on, so their address stays the same from day to day. */
  port: number;
  /** The background process ends after this long with no review open in a browser and no command waiting. */
  idleMs: number;
}

/** How a review is shown. */
export interface ReviewSettings {
  /**
   * The view a file's code opens in: its changes with what an agent folded away (focus), its
   * changes (diff), or every line (file). An agent can ask for another; the reviewer chooses last.
   */
  view: 'focus' | 'diff' | 'file';
}

export interface Settings {
  /** The file settings were read from, whether or not it exists. */
  file: string;
  exists: boolean;
  /** Mistakes in the file, as sentences. The built-in value is in use for each. */
  problems: string[];
  /** File endings (".zig") and exact file names ("BUILD") to language, added to the built-in table. */
  languages: Record<string, string>;
  lsp: LspSettings;
  web: WebSettings;
  review: ReviewSettings;
}

const GIB = 1024 ** 3;

/** The servers that work without any settings, when their command is installed. */
export const BUILT_IN_SERVERS: ServerSpec[] = [
  { name: 'go', languages: ['go'], roots: ['go.work', 'go.mod'], commands: [['gopls']], source: 'built-in' },
  {
    name: 'typescript',
    languages: ['typescript', 'tsx', 'javascript', 'jsx'],
    // A lockfile marks the root of a workspace of packages, so one server covers them all.
    roots: ['pnpm-workspace.yaml', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock', 'bun.lockb', 'deno.json', 'tsconfig.json', 'jsconfig.json', 'package.json'],
    // TypeScript 7 and later carry their own server; older projects use typescript-language-server.
    commands: [['tsc', '--lsp', '--stdio'], ['typescript-language-server', '--stdio']],
    source: 'built-in',
  },
  { name: 'rust', languages: ['rust'], roots: ['Cargo.lock', 'Cargo.toml'], commands: [['rust-analyzer']], source: 'built-in' },
  {
    name: 'python',
    languages: ['python'],
    roots: ['uv.lock', 'poetry.lock', 'pyproject.toml', 'setup.py', 'requirements.txt'],
    commands: [['pyright-langserver', '--stdio'], ['basedpyright-langserver', '--stdio'], ['pylsp']],
    source: 'built-in',
  },
];

/**
 * Half the machine's memory, and never more than 16 GiB. gopls on a 10,000 file Go module holds
 * about 11 GiB once loaded, so a smaller cap would stop it on the very projects it helps most.
 */
export function defaultMemoryBytes(total = totalmem()): number {
  return Math.min(16 * GIB, Math.floor(total / 2));
}

export function defaultSettings(file = configFile()): Settings {
  return {
    file,
    exists: false,
    problems: [],
    languages: {},
    lsp: {
      enabled: true,
      memoryBytes: defaultMemoryBytes(),
      idleMs: 15 * 60_000,
      environment: 'auto',
      trust: [],
      servers: BUILT_IN_SERVERS.map((s) => ({ ...s })),
    },
    web: { tailscale: false, port: 7283, idleMs: 30 * 60_000 },
    review: { view: 'focus' },
  };
}

const SIZE_UNITS: Record<string, number> = {
  b: 1, k: 1024, kb: 1000, kib: 1024, m: 1024 ** 2, mb: 1000 ** 2, mib: 1024 ** 2, g: GIB, gb: 1000 ** 3, gib: GIB, t: 1024 ** 4, tb: 1000 ** 4, tib: 1024 ** 4,
};

/** "12GiB", "512 MiB", "8GB" or a number of bytes. */
export function parseBytes(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
  if (typeof value !== 'string') return undefined;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([a-z]*)\s*$/i.exec(value);
  if (!m) return undefined;
  const unit = SIZE_UNITS[m[2]!.toLowerCase() || 'b'];
  return unit === undefined ? undefined : Math.floor(Number(m[1]) * unit);
}

const TIME_UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "15m", "90s", "1h30m" or a number of seconds; the result is in milliseconds. */
export function parseDuration(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.floor(value * 1000) : undefined;
  if (typeof value !== 'string' || !/^\s*(\d+(\.\d+)?\s*(ms|s|m|h|d)\s*)+$/i.test(value)) return undefined;
  let total = 0;
  for (const m of value.matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)/gi)) total += Number(m[1]) * TIME_UNITS[m[2]!.toLowerCase()]!;
  return Math.floor(total);
}

const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const words = (keys: string[]) => keys.map((k) => `"${k}"`).join(', ');

/**
 * A command as settings may give it: a program name found on the PATH, or an absolute path. A path
 * relative to anything is refused, so nothing in the folder a server starts in can stand in for it.
 */
function commandProblem(command: string[]): string | undefined {
  const program = expandHome(command[0] ?? '');
  if (!program) return 'the program name is empty';
  if (/[\\/]/.test(program) && !isAbsolute(program)) return `"${command[0]}" must be a program name or a full path, not a path relative to a folder`;
  return undefined;
}

/** Reads settings out of a parsed TOML document. Anything wrong is reported and left at its built-in value. */
export function settingsFrom(doc: unknown, file: string): Settings {
  const out = defaultSettings(file);
  out.exists = true;
  const bad = (key: string, expected: string) => void out.problems.push(`${key} ${expected}`);
  const unknown = (table: Record<string, unknown>, at: string, known: string[]) => {
    for (const key of Object.keys(table)) {
      if (!known.includes(key)) out.problems.push(`${at ? `${at}.` : ''}${key} is not a setting this version knows${at ? ` (${at} has ${words(known)})` : ''}`);
    }
  };
  if (!isTable(doc)) return out;
  unknown(doc, '', ['languages', 'lsp', 'web', 'review']);
  if (doc.review !== undefined) {
    if (!isTable(doc.review)) bad('review', 'must be a table');
    else {
      unknown(doc.review, 'review', ['view']);
      const view = doc.review.view;
      if (view !== undefined) {
        if (view === 'focus' || view === 'diff' || view === 'file') out.review.view = view;
        else bad('review.view', 'must be "focus", "diff" or "file"');
      }
    }
  }
  if (doc.web !== undefined) {
    if (!isTable(doc.web)) bad('web', 'must be a table');
    else {
      unknown(doc.web, 'web', ['tailscale', 'port', 'idle']);
      if (doc.web.tailscale !== undefined) {
        if (typeof doc.web.tailscale === 'boolean') out.web.tailscale = doc.web.tailscale;
        else bad('web.tailscale', 'must be true or false');
      }
      if (doc.web.port !== undefined) {
        const port = doc.web.port;
        if (typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535) out.web.port = port;
        else bad('web.port', 'must be a port number from 1024 to 65535');
      }
      if (doc.web.idle !== undefined) {
        const ms = parseDuration(doc.web.idle);
        if (ms === undefined || ms <= 0) bad('web.idle', 'must be a time like "30m" or "2h"');
        else out.web.idleMs = ms;
      }
    }
  }

  if (doc.languages !== undefined) {
    if (!isTable(doc.languages)) bad('languages', 'must be a table of language = ["ending", …]');
    else {
      for (const [language, endings] of Object.entries(doc.languages)) {
        if (!isStrings(endings)) bad(`languages.${language}`, 'must be a list of file endings like ".zig", or whole file names like "BUILD"');
        else for (const ending of endings) out.languages[ending.startsWith('.') ? ending.toLowerCase() : ending] = language;
      }
    }
  }

  const lsp = doc.lsp;
  if (lsp === undefined) return out;
  if (!isTable(lsp)) return bad('lsp', 'must be a table'), out;
  unknown(lsp, 'lsp', ['enabled', 'memory', 'idle', 'environment', 'trust', 'servers']);
  if (lsp.enabled !== undefined) {
    if (typeof lsp.enabled === 'boolean') out.lsp.enabled = lsp.enabled;
    else bad('lsp.enabled', 'must be true or false');
  }
  if (lsp.memory !== undefined) {
    const bytes = parseBytes(lsp.memory);
    if (bytes === undefined) bad('lsp.memory', 'must be a size like "12GiB" or "512MiB"; 0 for no limit');
    else out.lsp.memoryBytes = bytes;
  }
  if (lsp.idle !== undefined) {
    const ms = parseDuration(lsp.idle);
    if (ms === undefined) bad('lsp.idle', 'must be a time like "15m" or "1h"; 0 to never stop an idle server');
    else out.lsp.idleMs = ms;
  }
  if (lsp.environment !== undefined) {
    if (lsp.environment === 'auto' || lsp.environment === 'mise' || lsp.environment === 'none') out.lsp.environment = lsp.environment;
    else bad('lsp.environment', 'must be "auto", "mise" or "none"');
  }
  if (lsp.trust !== undefined) {
    if (!isStrings(lsp.trust)) bad('lsp.trust', 'must be a list of folders');
    else {
      for (const folder of lsp.trust) {
        const full = expandHome(folder);
        if (isAbsolute(full)) out.lsp.trust.push(posix.normalize(full).replace(/\/+$/, '') || '/');
        else bad('lsp.trust', `has "${folder}", which must be a full path or start with ~/`);
      }
    }
  }
  if (lsp.servers !== undefined) {
    if (!isTable(lsp.servers)) bad('lsp.servers', 'must be a table of servers, like [lsp.servers.go]');
    else out.lsp.servers = mergeServers(lsp.servers, out.problems);
  }
  return out;
}

const SERVER_KEYS = ['enabled', 'languages', 'roots', 'command', 'commands', 'options', 'settings', 'env'];

/** The person's rows first, each laid over the built-in row of the same name, then the other built-ins. */
function mergeServers(rows: Record<string, unknown>, problems: string[]): ServerSpec[] {
  const builtIn = new Map(BUILT_IN_SERVERS.map((s) => [s.name, s]));
  const out: ServerSpec[] = [];
  const dropped = new Set<string>();
  for (const [name, row] of Object.entries(rows)) {
    const at = `lsp.servers.${name}`;
    const bad = (key: string, expected: string) => void problems.push(`${at}.${key} ${expected}`);
    if (!isTable(row)) {
      problems.push(`${at} must be a table`);
      continue;
    }
    for (const key of Object.keys(row)) if (!SERVER_KEYS.includes(key)) problems.push(`${at}.${key} is not a setting this version knows (a server has ${words(SERVER_KEYS)})`);
    const base = builtIn.get(name);
    if (row.enabled !== undefined && typeof row.enabled !== 'boolean') bad('enabled', 'must be true or false');
    if (row.enabled === false) {
      dropped.add(name);
      continue;
    }
    const spec: ServerSpec = base
      ? { ...base, source: 'built-in, changed in settings' }
      : { name, languages: [], roots: [], commands: [], source: 'settings' };
    if (row.languages !== undefined) {
      if (isStrings(row.languages)) spec.languages = row.languages;
      else bad('languages', 'must be a list of language names, like ["go"]');
    }
    if (row.roots !== undefined) {
      if (isStrings(row.roots) && row.roots.every((r) => r && !/[\\/]/.test(r))) spec.roots = row.roots;
      else bad('roots', 'must be a list of file names that mark a project folder, like ["go.work", "go.mod"]');
    }
    const commands: unknown[] = [];
    if (row.command !== undefined && row.commands !== undefined) bad('command', 'and commands are both set; commands is used');
    if (row.commands !== undefined) {
      if (Array.isArray(row.commands)) commands.push(...row.commands);
      else bad('commands', 'must be a list of commands, each a list like ["gopls"]');
    } else if (row.command !== undefined) commands.push(row.command);
    const usable: string[][] = [];
    for (const command of commands) {
      const key = row.commands !== undefined ? 'commands' : 'command';
      if (!isStrings(command) || !command.length) bad(key, 'must be a program and its arguments as a list, like ["gopls"] (a single string is not split into words)');
      else {
        const problem = commandProblem(command);
        if (problem) bad(key, `cannot be used: ${problem}`);
        else usable.push([expandHome(command[0]!), ...command.slice(1)]);
      }
    }
    if (usable.length) spec.commands = usable;
    if (row.options !== undefined) {
      if (isTable(row.options)) spec.options = { ...row.options };
      else bad('options', 'must be a table');
    }
    if (row.settings !== undefined) {
      if (isTable(row.settings)) spec.settings = { ...row.settings };
      else bad('settings', 'must be a table');
    }
    if (row.env !== undefined) {
      if (isTable(row.env) && Object.values(row.env).every((v) => typeof v === 'string')) spec.env = { ...(row.env as Record<string, string>) };
      else bad('env', 'must be a table of text values');
    }
    if (!spec.languages.length) {
      problems.push(`${at} serves no language: give it languages, like languages = ["zig"]`);
      continue;
    }
    if (!spec.commands.length) {
      problems.push(`${at} has no command to run: give it command, like command = ["zls"]`);
      continue;
    }
    out.push(spec);
  }
  const named = new Set(out.map((s) => s.name));
  for (const spec of BUILT_IN_SERVERS) if (!named.has(spec.name) && !dropped.has(spec.name)) out.push({ ...spec });
  return out;
}

export interface LoadInputs extends PathInputs {
  /** Read this file instead of the one the environment points at. */
  file?: string;
}

/** Reads the settings file. A missing file is the built-in settings; a broken one says how in `problems`. */
export async function loadSettings(inputs: LoadInputs = {}): Promise<Settings> {
  const env = inputs.env ?? process.env;
  const file = inputs.file ?? configFile(inputs);
  let settings = defaultSettings(file);
  if (existsSync(file)) {
    try {
      settings = settingsFrom(parse(await readFile(file, 'utf8')), file);
    } catch (err) {
      settings.exists = true;
      // smol-toml names the line and column, and draws the place under it; the first line says enough.
      const what = err instanceof TomlError ? `${err.message.split('\n')[0]} (line ${err.line}, column ${err.column})` : err instanceof Error ? err.message : String(err);
      settings.problems.push(`The file could not be read, so built-in settings are in use: ${what}`);
    }
  }
  // RAVEN_LSP=off turns language servers off for one run, whatever the file says.
  if (/^(off|0|false|no)$/i.test(env.RAVEN_LSP ?? '')) settings.lsp.enabled = false;
  return settings;
}

/** The language of a file: the person's own table first, then the built-in one. */
export function languageFor(settings: Pick<Settings, 'languages'>, path: string): string | undefined {
  const base = posix.basename(path);
  const dot = base.lastIndexOf('.');
  return settings.languages[base] ?? (dot > 0 ? settings.languages[base.slice(dot).toLowerCase()] : undefined) ?? languageOf(path);
}

/** The first row that serves a language: the person's rows come before the built-in ones. */
export function serverFor(settings: Settings, language: string): ServerSpec | undefined {
  return settings.lsp.servers.find((s) => s.languages.includes(language));
}

/**
 * May this repository's own installed tools be run? Only when the person listed it, or a folder above
 * it, under lsp.trust. `roots` are the places the repository lives: its worktree and its main checkout.
 */
export function isTrusted(settings: Settings, roots: string[]): boolean {
  return settings.lsp.trust.some((folder) => roots.some((root) => root === folder || root.startsWith(folder === '/' ? '/' : `${folder}/`)));
}
