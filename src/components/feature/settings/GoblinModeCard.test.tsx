// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getDesktopUiPolicy = vi.hoisted(() => vi.fn());
const useSkillsList = vi.hoisted(() => vi.fn());
const goblinSettings = vi.hoisted(() => ({
  enabled: false,
  forceFullAccess: true,
  devInstructions: true,
  highReasoningEffort: true,
  defaultSkillModes: { "web-browsing": "forceOn" },
  isLoading: false,
  isUpdating: false,
  loadError: null,
  saveError: null,
  updateSettings: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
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

  it("renders discovered app-owned Skills and lets new defaults receive a policy", async () => {
    render(<GoblinModeCard />);
    fireEvent.click(screen.getByText("Default Skill policy"));

    const newSkillMode = await screen.findByRole("combobox", { name: "New Runtime Skill" });
    expect(screen.getByRole("combobox", { name: "Office Documents" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "web-browsing" })).toBeNull();
    expect(newSkillMode).toHaveProperty("value", "inherit");

    fireEvent.change(newSkillMode, { target: { value: "forceOff" } });

    await waitFor(() =>
      expect(goblinSettings.updateSettings).toHaveBeenCalledWith({
        defaultSkillModes: {
          "web-browsing": "forceOn",
          "new-runtime-skill": "forceOff",
        },
      }),
    );
  });
});
