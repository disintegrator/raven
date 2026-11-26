import type { PluginHandlerContext, PluginServerContext } from '@getpaseo/plugin/server';
import { handlers, type ReviewEngine } from '@paseo-review/core';
import { contracts, METHOD_NAMES, rpc } from '../shared/contracts.ts';
import { reviewAttachment } from './sink.ts';
import { reviewTarget } from './workspace.ts';

interface AgentEntry {
  agent: { id: string; workspaceId?: string | null; title?: string | null; provider?: string | null; status?: string | null; archivedAt?: string | null };
}

/** The whole Paseo adapter: every protocol method through the shared table, plus three Paseo methods. */
export function registerHandlers(server: PluginServerContext, engine: ReviewEngine): void {
  const table = handlers(engine);
  for (const name of METHOD_NAMES) {
    const handle = table[name] as (input: unknown) => Promise<unknown>;
    server.handle(contracts[name] as never, ((input: unknown) => handle(input)) as never);
  }

  server.handle(rpc.openWorkspace, async ({ workspaceId, scope }, { paseo }) => {
    const target = await reviewTarget(paseo, workspaceId);
    const summary = await engine.open({
      dir: target.dir,
      ...(target.base ? { base: target.base, ...(target.baseReason ? { baseReason: target.baseReason } : {}) } : {}),
      ...(scope === 'all' ? { head: 'WORKTREE' } : {}),
      ...(target.reviewId ? { reviewId: target.reviewId } : {}),
    });
    return { ...summary, title: target.title, ...(target.pullRequest ? { pullRequest: target.pullRequest } : {}) };
  });
  server.handle(rpc.agents, async ({ workspaceId }, { paseo }) => ({ agents: await workspaceAgents(paseo, workspaceId) }));
  server.handle(rpc.send, async ({ changeSetId, agentId }, { paseo }) => {
    const { markdown, comments } = await engine.feedback(changeSetId);
    if (!comments.length) return { sent: 0 };
    const attachment = reviewAttachment(engine.summary(changeSetId), comments, (path) => engine.file(changeSetId, path));
    await paseo.agents.ref(agentId).send(markdown, { attachments: [attachment] as never });
    await engine.markSent(changeSetId, comments.map((c) => c.id), `paseo-agent:${agentId}`);
    return { sent: comments.length };
  });
}

async function workspaceAgents(paseo: PluginHandlerContext['paseo'], workspaceId: string) {
  const { entries } = (await paseo.agents.list()) as unknown as { entries: AgentEntry[] };
  return entries
    .map((e) => e.agent)
    .filter((a) => a.workspaceId === workspaceId && !a.archivedAt)
    .map((a) => ({ id: a.id, title: a.title || a.provider || a.id, status: a.status ?? 'unknown' }));
}
