// How the language servers of a change stand, in words: a few for the header, one for each server,
// and what their memory comes to. Plain data in and out, as the other models are.
import type { LspServer, LspStatus } from '@raven/protocol';

export type StateTone = 'plain' | 'good' | 'warn';

/** "tsc", "tsc and pyright-langserver", "a, b and c". */
export const listed = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export const bytes = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GiB` : `${Math.round(n / 1024 ** 2)} MiB`);

/** How a server stands, in a word or two, and the tone of its tag. */
export const SERVER_STATE: Record<LspServer['state'], [word: string, tone: StateTone]> = {
  off: ['off', 'plain'],
  idle: ['not started', 'plain'],
  starting: ['starting', 'warn'],
  loading: ['reading the project', 'warn'],
  ready: ['ready', 'good'],
  missing: ['not installed', 'warn'],
  failed: ['stopped', 'warn'],
};

export const isMoving = (s: LspServer) => s.state === 'starting' || s.state === 'loading';

/** How lookups stand, for the header: precise, loading, or text search, and why. */
export function lookupsInWords(st: LspStatus | null | undefined): { text: string; tone: StateTone; why: string } {
  const rows = st?.enabled && !st.note ? st.servers : [];
  const busy = rows.filter(isMoving);
  const good = rows.filter((s) => s.state === 'ready' || s.state === 'idle');
  const bad = rows.filter((s) => s.state === 'missing' || s.state === 'failed');
  const offered = bad.filter((s) => s.own);
  const why = offered.length
    ? `This repository has its own ${listed(offered.map((s) => s.own!))}, which is not run until you allow it here.`
    : `No language server could be used for ${bad.map((s) => s.name).join(', ')}: those lookups are text searches.`;
  if (busy.length) return { text: `loading ${busy.map((s) => s.name).join(', ')}`, tone: 'warn', why: 'A language server is reading the project. Until it has, names are looked up by text search.' };
  if (good.length && !bad.length) return { text: 'precise', tone: 'good', why: 'Names are looked up by a language server.' };
  if (good.length) return { text: `precise for ${good.map((s) => s.name).join(', ')}`, tone: 'warn', why };
  return { text: 'text search', tone: bad.length ? 'warn' : 'plain', why: st?.note ?? (bad.length ? why : 'Names are looked up by text search.') };
}

/** What the servers hold together, and what they may. */
export function memoryInWords(st: LspStatus): string {
  const held = st.used
    ? `All language servers together hold ${bytes(st.used)}${st.budget ? ` of the ${bytes(st.budget)} they may.` : '. No limit is set.'}`
    : st.budget
      ? `All language servers together may hold ${bytes(st.budget)}.`
      : 'No limit is set on the memory language servers hold.';
  return held + (st.budget ? ' Past that, the one asked longest ago is stopped.' : '');
}

/** The repository's own tools that a server of this change would run, were they allowed. */
export const ownTools = (st: LspStatus) => [...new Set(st.servers.map((s) => s.own).filter((own): own is string => !!own))];

/** What the settings file can say, as an example. */
export const SETTINGS_EXAMPLE = `[lsp]
memory = "16GiB"                  # all servers together
idle = "15m"                      # stop a server nobody has asked anything for this long
trust = ["~/code/my-team"]        # folders whose repositories may run their own tools

[lsp.servers.go]                  # change a built-in server
command = ["/full/path/to/gopls"]

[lsp.servers.zig]                 # add one
languages = ["zig"]
roots = ["build.zig"]
command = ["zls"]

[languages]                       # file endings the built-in table does not know
zig = [".zig", ".zon"]`;
