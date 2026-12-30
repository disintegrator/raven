// The script of a shared file, and ui-sdk's bridge for agents beside it: the bridge
// lists every control of the page with its name, which is how a test finds one that has none.
import { createAgent } from '@ui-sdk/react/agent';
import '../../src/web/viewer.ts';

(window as unknown as { agent: ReturnType<typeof createAgent> }).agent = createAgent();
