// Where the tool keeps its settings. The settings file belongs to the person using the tool: it is
// read from their own configuration folder and never from a repository under review.
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/** The tool's name, as it appears in paths. */
export const APP = 'raven';
export const CONFIG_FILE = 'config.toml';

export interface PathInputs {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  home?: string;
}

/**
 * The folder settings live in: $XDG_CONFIG_HOME/raven wherever XDG_CONFIG_HOME is set, else the
 * platform's own place for settings (~/.config on Linux and other Unix systems,
 * ~/Library/Application Support on macOS, %APPDATA% on Windows).
 */
export function configDir(inputs: PathInputs = {}): string {
  const env = inputs.env ?? process.env;
  const platform = inputs.platform ?? process.platform;
  const home = inputs.home ?? homedir();
  const p = platform === 'win32' ? win32 : posix;
  // The XDG specification says a relative path here is invalid and must be ignored.
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg && p.isAbsolute(xdg)) return p.join(xdg, APP);
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', APP);
  if (platform === 'win32') {
    const roaming = env.APPDATA && p.isAbsolute(env.APPDATA) ? env.APPDATA : p.join(home, 'AppData', 'Roaming');
    return p.join(roaming, APP);
  }
  return p.join(home, '.config', APP);
}

/** The settings file: $RAVEN_CONFIG when set (to try another file), else config.toml in configDir. */
export function configFile(inputs: PathInputs = {}): string {
  const env = inputs.env ?? process.env;
  const platform = inputs.platform ?? process.platform;
  const p = platform === 'win32' ? win32 : posix;
  if (env.RAVEN_CONFIG) return p.resolve(env.RAVEN_CONFIG);
  return p.join(configDir(inputs), CONFIG_FILE);
}

/** A path as the person wrote it in their settings: ~ is their home folder. */
export function expandHome(path: string, home = homedir()): string {
  if (path === '~') return home;
  if (path.startsWith('~/') || path.startsWith('~\\')) return posix.join(home, path.slice(2));
  return path;
}

/** A path for showing: the home folder is written ~. */
export function tildePath(path: string, home = homedir()): string {
  if (path === home) return '~';
  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}
