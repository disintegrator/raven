// Where the tool keeps its settings. The settings file belongs to the person using the tool: it is
// read from their own configuration folder and never from a repository under review.
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** The tool's name, as it appears in paths. */
export const APP = 'raven';
export const CONFIG_FILE = 'config.toml';

export interface PathInputs {
  env?: Record<string, string | undefined>;
  home?: string;
}

/**
 * The folder settings live in: $XDG_CONFIG_HOME/raven wherever XDG_CONFIG_HOME is set, else
 * ~/.config/raven. That holds on macOS too, where command-line tools keep their settings there
 * rather than in ~/Library.
 */
export function configDir(inputs: PathInputs = {}): string {
  const env = inputs.env ?? process.env;
  const home = inputs.home ?? homedir();
  // The XDG specification says a relative path here is invalid and must be ignored.
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg && isAbsolute(xdg)) return join(xdg, APP);
  return join(home, '.config', APP);
}

/** The settings file: $RAVEN_CONFIG when set (to try another file), else config.toml in configDir. */
export function configFile(inputs: PathInputs = {}): string {
  const env = inputs.env ?? process.env;
  if (env.RAVEN_CONFIG) return resolve(env.RAVEN_CONFIG);
  return join(configDir(inputs), CONFIG_FILE);
}

/** A path as the person wrote it in their settings: ~ is their home folder. */
export function expandHome(path: string, home = homedir()): string {
  if (path === '~') return home;
  if (path.startsWith('~/')) return join(home, path.slice(2));
  return path;
}

/** A path for showing: the home folder is written ~. */
export function tildePath(path: string, home = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}
