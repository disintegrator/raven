// The systems raven runs on. It is built for Linux and macOS. Windows is not supported (decision
// 0010): nothing in raven was ever run there, and the background process that serves reviews needs
// a Unix socket. So it says so at the door, in one sentence, instead of failing somewhere inside.

/** Why raven does not run on this system, or undefined when it does. */
export function unsupported(platform: NodeJS.Platform = process.platform): string | undefined {
  return platform === 'win32' ? 'raven does not run on Windows. It is built for Linux and macOS.' : undefined;
}
