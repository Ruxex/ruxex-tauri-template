import { describe, expect, it } from "vitest";

import {
  BROWSER_USE_NAMESPACE,
  browserUseDynamicTools,
  normalizeBrowserToolResult,
  withBrowserUseTools,
} from "./tool-contract";

describe("BrowserUse tool contract", () => {
  it("registers only the supported browser operations in one namespace", () => {
    expect(BROWSER_USE_NAMESPACE).toBe("ruxex_browser");
    expect(browserUseDynamicTools).toHaveLength(1);
    expect(browserUseDynamicTools[0]).toMatchObject({
      type: "namespace",
      name: BROWSER_USE_NAMESPACE,
    });
    expect(browserUseDynamicTools[0].type === "namespace" && browserUseDynamicTools[0].tools.map(({ name }) => name)).toEqual([
      "get_state",
      "snapshot",
      "navigate",
      "click",
      "fill",
      "press",
      "scroll",
      "screenshot",
    ]);
  });

  it("keeps text and image outputs in App Server's content item format", () => {
    expect(normalizeBrowserToolResult({ title: "Example" })).toEqual({
      success: true,
      contentItems: [{ type: "inputText", text: '{"title":"Example"}' }],
    });
    expect(normalizeBrowserToolResult({ imageUrl: "data:image/jpeg;base64,abc" })).toEqual({
      success: true,
      contentItems: [{ type: "inputImage", imageUrl: "data:image/jpeg;base64,abc" }],
    });
  });

  it("preserves other dynamic tools while replacing its own namespace", () => {
    const existing = [{ type: "function" as const, name: "custom", description: "custom", inputSchema: {} }];
    const merged = withBrowserUseTools([...existing, browserUseDynamicTools[0]]);

    expect(merged[0]).toBe(existing[0]);
    expect(merged.filter((item) => item.type === "namespace" && item.name === BROWSER_USE_NAMESPACE)).toHaveLength(1);
  });

  it("returns a bounded failure message for invalid or unsuccessful results", () => {
    expect(normalizeBrowserToolResult({ success: false, error: "Tab is closed" })).toEqual({
      success: false,
      contentItems: [{ type: "inputText", text: "Tab is closed" }],
    });
    expect(normalizeBrowserToolResult(null)).toEqual({
      success: false,
      contentItems: [{ type: "inputText", text: "Browser host returned an invalid response." }],
    });
  });
});
