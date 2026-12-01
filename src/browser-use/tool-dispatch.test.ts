import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { dispatchBrowserToolCall } from "./tool-dispatch";

describe("dispatchBrowserToolCall", () => {
  beforeEach(() => invoke.mockReset());

  it("routes the supported namespace to the native BrowserController", async () => {
    invoke.mockResolvedValue({ title: "Example" });

    await expect(
      dispatchBrowserToolCall({ namespace: "ruxex_browser", tool: "snapshot", arguments: {} }),
    ).resolves.toMatchObject({ success: true });
    expect(invoke).toHaveBeenCalledWith("browser_use_call", { tool: "snapshot", arguments: {} });
  });

  it("returns a tool failure for native bridge errors or an unknown namespace", async () => {
    await expect(dispatchBrowserToolCall({ namespace: "other", tool: "click", arguments: {} })).resolves.toMatchObject(
      { success: false },
    );
    expect(invoke).not.toHaveBeenCalled();

    invoke.mockResolvedValue({ success: false, error: "Chrome extension is disconnected" });
    await expect(
      dispatchBrowserToolCall({ namespace: "ruxex_browser", tool: "click", arguments: { ref: "r1" } }),
    ).resolves.toMatchObject({ success: false, contentItems: [{ text: expect.stringContaining("disconnected") }] });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
