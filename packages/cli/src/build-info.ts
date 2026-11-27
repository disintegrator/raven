// What the release build tells the program about itself. scripts/build.ts defines RAVEN_VERSION when
// it compiles a binary; run from source, the program is the checkout it is in.
declare const RAVEN_VERSION: string | undefined;

/** The release this is, or "dev" when run from source. */
export const version: string = typeof RAVEN_VERSION === 'string' ? RAVEN_VERSION : 'dev';

/** True in a binary made by scripts/build.ts: no source files beside it, and the binary is the program. */
export const compiled: boolean = typeof Bun !== 'undefined' && Bun.isStandaloneExecutable;
