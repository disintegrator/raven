import { useRpc, type PluginWorkspacePanelProps } from '@getpaseo/plugin/client';
import { Markdown } from '@getpaseo/plugin/client/ui';
import type { MethodName } from '@paseo-review/protocol';
import type { HostTheme, ReviewClient } from '@paseo-review/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { contracts, METHOD_NAMES, rpc, type Caller } from '../shared/contracts.ts';
import { followCodeFont, mountReviewOnWeb, type CodeFont, type MountedReview } from './web.ts';

/** A word that only appears in the hidden probe block. */
const PROBE = 'paseo_review_font_probe';

type Colors = PluginWorkspacePanelProps['theme']['colors'];

/** Paseo's theme tokens, as the review app's colours. Dark or light is read from the background. */
function hostTheme(c: Colors, font: CodeFont | null): HostTheme {
  const hex = c.surface0.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);
  return { ...c, dark: 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 128, ...(font ? { fontMono: font.family, codeFontSize: font.size } : {}) };
}

/** One RPC caller per protocol method. Hooks run in a fixed order, so this is safe to call each render. */
function useProtocol() {
  const callers = {} as Record<MethodName, Caller>;
  for (const name of METHOD_NAMES) callers[name] = useRpc(contracts[name] as never) as Caller;
  return callers;
}

export function ReviewPanel({ theme, workspaceId, layout }: PluginWorkspacePanelProps) {
  const callers = useRef(useProtocol());
  callers.current = useProtocol();
  const openWorkspace = useRpc(rpc.openWorkspace);
  const listAgents = useRpc(rpc.agents);
  const send = useRpc(rpc.send);
  const host = useRef<View>(null);
  const probe = useRef<View>(null);
  const [font, setFont] = useState<CodeFont | null>(null);
  const mounted = useRef<MountedReview | null>(null);
  const dir = useRef('');

  const client = useMemo<ReviewClient>(
    () => ({
      get dir() {
        return dir.current;
      },
      call: (method, input) => callers.current[method](input) as never,
      openChange: async (scope) => {
        const summary = await openWorkspace({ workspaceId, scope });
        dir.current = summary.repoRoot;
        return summary;
      },
      agents: async () => (await listAgents({ workspaceId })).agents,
      send: async (changeSetId, agentId) => (await send({ changeSetId, agentId })).sent,
    }),
    // The RPC callers are stable for a host connection; the review is per workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaceId],
  );

  useEffect(() => followCodeFont(probe.current, PROBE, setFont), []);
  useEffect(() => {
    mounted.current = mountReviewOnWeb(host.current, client, hostTheme(theme.colors, font));
    return () => {
      mounted.current?.destroy();
      mounted.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);
  useEffect(() => mounted.current?.setTheme(hostTheme(theme.colors, font)), [theme, font]);

  if (Platform.OS !== 'web') {
    return (
      <View style={{ flex: 1, padding: layout.compact ? 16 : 24, gap: 8, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: '600' }}>Review</Text>
        <Text style={{ color: theme.colors.foregroundMuted, lineHeight: 20 }}>
          The review runs in the desktop app and in the browser. A reader for phones comes later.
        </Text>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, position: 'relative' }}>
      <View ref={host} style={{ flex: 1, position: 'relative', backgroundColor: theme.colors.surface1 }} />
      {/* Off screen: Paseo renders this with the user's code font, which the review then uses. */}
      <View ref={probe} pointerEvents="none" aria-hidden style={{ position: 'absolute', left: -10000, top: 0, width: 400, opacity: 0 }}>
        <Markdown>{'```\n' + PROBE + '\n```'}</Markdown>
      </View>
    </View>
  );
}
