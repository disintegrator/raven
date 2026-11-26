// Paseo RPC contracts. Every vendor-agnostic method comes straight from the protocol table; the few
// Paseo-specific ones (opening a workspace's change, listing agents, sending to an agent) are added here.
import { defineRpc, type PluginRpcContract } from '@getpaseo/plugin';
import { ChangeSetSummary, methods, type MethodName } from '@paseo-review/protocol';
import { z } from 'zod';

type Method<M extends MethodName> = (typeof methods)[M];
export type ProtocolContracts = { [M in MethodName]: PluginRpcContract<Method<M>['input'], Method<M>['output']> };

export const METHOD_NAMES = Object.keys(methods) as MethodName[];

/** A protocol method as the client calls it, with its types erased. */
export type Caller = (input: unknown) => Promise<unknown>;

/** Paseo accepts only /^[a-z][a-z0-9._-]*$/ as an RPC name, so review.setPosition becomes review.review.set-position. */
export const rpcName = (method: string) => `review.${method.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/** One Paseo RPC per protocol method, keeping each method's own types. */
export const contracts = Object.fromEntries(
  METHOD_NAMES.map((name) => [name, defineRpc({ name: rpcName(name), input: methods[name].input, output: methods[name].output })]),
) as unknown as ProtocolContracts;

export const rpc = {
  /** Opens the change in a workspace: its branch against the pull request's base (or the default branch). */
  openWorkspace: defineRpc({
    name: 'review.workspace.open',
    input: z.object({
      workspaceId: z.string(),
      /** 'all' is everything since the base, uncommitted work included (Paseo's own "All" diff). */
      scope: z.enum(['all', 'committed']).default('all'),
    }),
    output: ChangeSetSummary.extend({ title: z.string(), pullRequest: z.number().int().optional() }),
  }),
  agents: defineRpc({
    name: 'review.agents.list',
    input: z.object({ workspaceId: z.string() }),
    output: z.object({ agents: z.array(z.object({ id: z.string(), title: z.string(), status: z.string() })) }),
  }),
  send: defineRpc({
    name: 'review.feedback.send',
    input: z.object({ changeSetId: z.string(), agentId: z.string() }),
    output: z.object({ sent: z.number().int() }),
  }),
} as const;
