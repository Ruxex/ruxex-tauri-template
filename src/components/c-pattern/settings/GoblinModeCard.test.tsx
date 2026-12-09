// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getDesktopUiPolicy = vi.hoisted(() => vi.fn());
const useSkillsList = vi.hoisted(() => vi.fn());
const isTauri = vi.hoisted(() => vi.fn());
const goblinSettings = vi.hoisted(() => ({
  enabled: false,
  forceFullAccess: true,
  devInstructions: true,
  highReasoningEffort: true,
  defaultSkillModes: {} as Record<string, "forceOn" | "forceOff">,
  isLoading: false,
  isUpdating: false,
  loadError: null,
  saveError: null,
  updateSettings: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri }));
vi.mock("@/app/goblin-mode", () => ({ useGoblinSettings: () => goblinSettings }));
vi.mock("@/app-server/hooks", () => ({ useSkillsList }));
vi.mock("@/app-server/runtime-queries", () => ({
  useAppServerStatus: () => ({ data: { appServerVersion: "test" }, isLoading: false, error: null }),
}));
vi.mock("@/app/ui-preferences", () => ({
  useUiPreferences: () => ({ preferences: { goblinEffects: false }, update: vi.fn() }),
}));
vi.mock("@/platform/skill-policy", () => ({ getDesktopUiPolicy }));

import { GoblinModeCard } from "./GoblinModeCard";

describe("GoblinModeCard default Skill policy", () => {
  afterEach(cleanup);

  beforeEach(() => {
    isTauri.mockReturnValue(true);
    goblinSettings.defaultSkillModes = {
      "web-browsing": "forceOn",
      "office-documents": "forceOn",
    };
    getDesktopUiPolicy.mockReset().mockResolvedValue({
      hiddenSkills: [],
      defaultSkillRoots: ["/app/vendored/skills"],
      systemSkillRoots: ["/ruxex/skills/.system"],
      userSkillRoots: ["/home/user/.agents/skills"],
    });
    goblinSettings.updateSettings.mockReset().mockResolvedValue(undefined);
    useSkillsList.mockReturnValue({
      isLoading: false,
      error: null,
      data: {
        data: [
          {
            cwd: "/workspace",
            errors: [],
            skills: [
              {
                name: "office-documents",
                description: "",
                path: "/app/vendored/skills/documents/SKILL.md",
                scope: "system",
                enabled: true,
                interface: { displayName: "Office Documents" },
              },
              {
                name: "new-runtime-skill",
                description: "",
                path: "/ruxex/skills/.system/new-runtime-skill/SKILL.md",
                scope: "system",
                enabled: false,
                interface: { displayName: "New Runtime Skill" },
              },
              {
                name: "web-browsing",
                description: "",
                path: "/home/user/.agents/skills/web-browsing/SKILL.md",
                scope: "user",
                enabled: true,
                interface: null,
              },
            ],
          },
        ],
      },
    });
  });

  it("does not load native skill policy and disables execution settings in a browser", async () => {
    isTauri.mockReturnValue(false);
    render(<GoblinModeCard />);
    expect(
      (screen.getByRole("checkbox", { name: "Enforce full access permissions" }) as HTMLInputElement).disabled,
    ).toBe(true);
    expect(getDesktopUiPolicy).not.toHaveBeenCalled();
    expect(goblinSettings.updateSettings).not.toHaveBeenCalled();
  });

  it("renders each app-owned default Skill as a binary force-on switch", async () => {
    const { rerender } = render(<GoblinModeCard />);
    fireEvent.click(screen.getByText("Default Skill policy"));

    const newSkillSwitch = await screen.findByRole("switch", { name: "New Runtime Skill" });
    const officeSkillSwitch = screen.getByRole("switch", { name: "Office Documents" });
    expect(newSkillSwitch).toHaveProperty("checked", false);
    expect(officeSkillSwitch).toHaveProperty("checked", true);
    expect(screen.queryByRole("switch", { name: "web-browsing" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();

    fireEvent.click(newSkillSwitch);

    await waitFor(() =>
      expect(goblinSettings.updateSettings).toHaveBeenCalledWith({
        defaultSkillModes: {
          "web-browsing": "forceOn",
          "office-documents": "forceOn",
          "new-runtime-skill": "forceOn",
        },
      }),
    );

    goblinSettings.defaultSkillModes["new-runtime-skill"] = "forceOn";
    rerender(<GoblinModeCard />);
    const enabledSkillSwitch = screen.getByRole("switch", { name: "New Runtime Skill" });
    expect(enabledSkillSwitch).toHaveProperty("checked", true);
    fireEvent.click(enabledSkillSwitch);

    await waitFor(() =>
      expect(goblinSettings.updateSettings).toHaveBeenLastCalledWith({
        defaultSkillModes: {
          "web-browsing": "forceOn",
          "office-documents": "forceOn",
          "new-runtime-skill": "forceOff",
        },
      }),
    );
  });
});
