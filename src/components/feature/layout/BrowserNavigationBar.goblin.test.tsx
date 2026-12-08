// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readGoblinSettings = vi.hoisted(() => vi.fn());
const updateGoblinSettings = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@/platform/native", () => ({
  DEFAULT_GOBLIN_SETTINGS: {
    enabled: false,
    forceFullAccess: true,
    devInstructions: true,
    highReasoningEffort: true,
    defaultSkillModes: {},
  },
  readGoblinSettings,
  updateGoblinSettings,
}));
import { BrowserNavigationBar } from "./BrowserNavigationBar";

describe("BrowserNavigationBar Goblin Mode", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    readGoblinSettings.mockResolvedValue({
      enabled: false,
      forceFullAccess: true,
      devInstructions: true,
      highReasoningEffort: true,
      defaultSkillModes: {},
    });
    updateGoblinSettings.mockResolvedValue({
      enabled: true,
      forceFullAccess: true,
      devInstructions: true,
      highReasoningEffort: true,
      defaultSkillModes: {},
    });
  });

  it("loads the saved mode and enables it only after confirmation", async () => {
    render(
      <MemoryRouter>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );
    const button = screen.getByRole("button", { name: "Manage Goblin Mode" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Enable Goblin Mode?" })).toBeTruthy();
    expect(updateGoblinSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Enable Goblin Mode" }));
    await waitFor(() => expect(updateGoblinSettings).toHaveBeenCalledWith({ enabled: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.documentElement.dataset.goblinMode).toBe("enabled");
  });

  it("keeps the dialog open and reports a save failure", async () => {
    updateGoblinSettings.mockRejectedValue(new Error("unavailable"));
    render(
      <MemoryRouter>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );
    const button = screen.getByRole("button", { name: "Manage Goblin Mode" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Enable Goblin Mode" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be saved");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.documentElement.dataset.goblinMode).toBe("disabled");
  });
});
