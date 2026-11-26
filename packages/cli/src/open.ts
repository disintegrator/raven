// Opening the review in a browser, when there is one to open it in. On a machine with no screen (a
// remote dev box) there is none, and the link that is always printed is the way in.
import { spawn } from 'node:child_process';

/** The command that opens an address here, or undefined when this machine has no browser to show. */
export function opener(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string[] | undefined {
  // BROWSER=none says there is none to use. Editors that run a terminal on a remote machine set
  // BROWSER to something that opens the address on the person's own machine.
  if (env.BROWSER === 'none') return undefined;
  if (env.BROWSER) return env.BROWSER.split(' ').filter(Boolean);
  if (platform === 'darwin') return ['open'];
  if (platform === 'win32') return ['cmd', '/c', 'start', ''];
  return env.DISPLAY || env.WAYLAND_DISPLAY ? ['xdg-open'] : undefined;
}

/** Opens an address in the person's browser. Says whether a browser was asked to; failing is not an error. */
export function openInBrowser(url: string, env: Record<string, string | undefined> = process.env): boolean {
  const command = opener(env);
  if (!command) return false;
  try {
    const child = spawn(command[0]!, [...command.slice(1), url], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
