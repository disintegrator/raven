import type { PluginServerContext } from '@getpaseo/plugin/server';
import { ReviewEngine } from '@paseo-review/core';
import { registerHandlers } from './server/handlers.ts';

export default function contribute(server: PluginServerContext) {
  const engine = new ReviewEngine();
  registerHandlers(server, engine);
  // Paseo does not restart a plugin process that dies, and this one now runs other programs
  // (language servers) whose pipes can break at any moment. A fault in one lookup must not end
  // the review: it is written to the plugin's log and the process carries on.
  const report = (kind: string) => (err: unknown) => process.stderr.write(`paseo-review: ${kind}: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  const onException = report('uncaught exception');
  const onRejection = report('unhandled rejection');
  process.on('uncaughtException', onException);
  process.on('unhandledRejection', onRejection);
  return async () => {
    process.off('uncaughtException', onException);
    process.off('unhandledRejection', onRejection);
    // Stops every language server the engine started.
    await engine.dispose();
  };
}
