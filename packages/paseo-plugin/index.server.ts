import type { PluginServerContext } from '@getpaseo/plugin/server';
import { ReviewEngine } from '@paseo-review/core';
import { registerHandlers } from './server/handlers.ts';

export default function contribute(server: PluginServerContext) {
  const engine = new ReviewEngine();
  registerHandlers(server, engine);
  return () => engine.dispose();
}
