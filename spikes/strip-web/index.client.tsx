// Plugin-shaped entry used ONLY by test/paseo-compile.mjs, which runs Paseo 0.17.3's own
// compilePlugin() on it to check that CodeMirror bundles under Paseo's esbuild options.
// It is never installed into Paseo.
import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useLayoutEffect, useRef } from "react";
import { View } from "react-native";
import { mountStripOnView } from "./client/web";

// Real sources would come from the engine over plugin RPC.
const files = { "certificate.go": "package tailnetgateway\n", "gateway.go": "package tailnetgateway\n", "statestore.go": "package tailnetgateway\n" };

function StripPanel({ theme }: PluginWorkspacePanelProps) {
  const host = useRef<View>(null);
  useLayoutEffect(() => {
    const handle = mountStripOnView(host.current, files);
    return () => handle?.destroy();
  }, []);
  return <View ref={host} style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }} />;
}

export default function contribute(client: PluginClientContext) {
  const remove = client.addWorkspacePanel({
    id: "strip-spike",
    title: "Strip spike",
    icon: "PanelsTopLeft",
    context: "workspace",
    Component: StripPanel,
  });
  return () => remove();
}

// Test-only export: lets the browser check evaluate the compiled bundle without React Native.
export { mountStripOnView };
