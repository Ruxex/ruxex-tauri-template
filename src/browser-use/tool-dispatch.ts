import { invoke } from "@tauri-apps/api/core";

import type { v2 } from "@/protocol";
import { BROWSER_USE_NAMESPACE, normalizeBrowserToolResult } from "./tool-contract";

export type BrowserToolCall = {
  namespace: string | null;
  tool: string;
  arguments: unknown;
};

const SUPPORTED_TOOLS = new Set([
  "get_state",
  "snapshot",
  "navigate",
  "click",
  "fill",
  "press",
  "scroll",
  "screenshot",
]);

export async function dispatchBrowserToolCall(call: BrowserToolCall): Promise<v2.DynamicToolCallResponse> {
  if (call.namespace !== BROWSER_USE_NAMESPACE || !SUPPORTED_TOOLS.has(call.tool)) {
    return normalizeBrowserToolResult({ success: false, error: "Unsupported BrowserUse tool call." });
  }

  try {
    const result = await invoke<unknown>("browser_use_call", {
      tool: call.tool,
      arguments: call.arguments,
    });
    return normalizeBrowserToolResult(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Browser operation failed.";
    return normalizeBrowserToolResult({ success: false, error: message });
  }
}
