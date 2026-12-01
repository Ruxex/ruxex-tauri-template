import type { v2 } from "@/protocol";
import type { JsonValue } from "@/protocol/generated/serde_json/JsonValue";

export const BROWSER_USE_NAMESPACE = "ruxex_browser";

type ToolName = "get_state" | "snapshot" | "navigate" | "click" | "fill" | "press" | "scroll" | "screenshot";

function tool(
  name: ToolName,
  description: string,
  properties: Record<string, JsonValue> = {},
  required: string[] = [],
) {
  return {
    type: "function" as const,
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export const browserUseDynamicTools: v2.DynamicToolSpec[] = [
  {
    type: "namespace",
    name: BROWSER_USE_NAMESPACE,
    description: "Inspect and operate the Chrome tab explicitly connected by the user.",
    tools: [
      tool("get_state", "Return the connected tab URL, title, and loading state."),
      tool("snapshot", "Return visible page text and interactive elements with short-lived reference IDs."),
      tool(
        "navigate",
        "Navigate the connected tab to an HTTP or HTTPS URL.",
        {
          url: { type: "string", description: "Absolute HTTP or HTTPS URL." },
        },
        ["url"],
      ),
      tool(
        "click",
        "Click a visible interactive element from the latest snapshot.",
        {
          ref: { type: "string", description: "Element reference from the latest page snapshot." },
        },
        ["ref"],
      ),
      tool(
        "fill",
        "Set a text input or textarea from the latest snapshot.",
        {
          ref: { type: "string", description: "Input reference from the latest page snapshot." },
          value: { type: "string", description: "Text to enter." },
        },
        ["ref", "value"],
      ),
      tool(
        "press",
        "Press a supported key on a visible interactive element.",
        {
          ref: { type: "string", description: "Element reference from the latest page snapshot." },
          key: { type: "string", enum: ["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp"] },
        },
        ["ref", "key"],
      ),
      tool(
        "scroll",
        "Scroll the connected page by a bounded amount.",
        {
          direction: { type: "string", enum: ["up", "down"] },
          amount: { type: "integer", minimum: 100, maximum: 1200 },
        },
        ["direction", "amount"],
      ),
      tool("screenshot", "Capture the connected tab when it is the active Chrome tab."),
    ],
  },
];

export function withBrowserUseTools(tools: v2.DynamicToolSpec[] | null | undefined): v2.DynamicToolSpec[] {
  return [
    ...(tools ?? []).filter((candidate) => candidate.type !== "namespace" || candidate.name !== BROWSER_USE_NAMESPACE),
    ...browserUseDynamicTools,
  ];
}

const MAX_ERROR_LENGTH = 3000;

export function normalizeBrowserToolResult(value: unknown): v2.DynamicToolCallResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return failure("Browser host returned an invalid response.");
  }

  const result = value as Record<string, unknown>;
  if (result.success === false || typeof result.error === "string") {
    const message =
      typeof result.error === "string" ? result.error.slice(0, MAX_ERROR_LENGTH) : "Browser action failed.";
    return failure(message);
  }

  if (typeof result.imageUrl === "string" && result.imageUrl.startsWith("data:image/")) {
    return { success: true, contentItems: [{ type: "inputImage", imageUrl: result.imageUrl }] };
  }

  try {
    return { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(value) }] };
  } catch {
    return failure("Browser host returned a response that could not be encoded.");
  }
}

function failure(message: string): v2.DynamicToolCallResponse {
  return {
    success: false,
    contentItems: [{ type: "inputText", text: message.slice(0, MAX_ERROR_LENGTH) }],
  };
}
