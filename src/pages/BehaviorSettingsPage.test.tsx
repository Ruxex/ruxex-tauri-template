// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/c-pattern/settings/SettingsCards", () => ({
  GoblinModeCard: () => <section aria-label="Goblin Mode panel" />,
  SystemPromptCard: () => <section aria-label="System prompt panel" />,
}));

import { BehaviorSettingsPage } from "./BehaviorSettingsPage";

describe("BehaviorSettingsPage", () => {
  afterEach(cleanup);

  it("groups the system prompt and Goblin Mode panels under Behavior", () => {
    render(<BehaviorSettingsPage />);

    expect(screen.getByRole("heading", { name: "Behavior" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "System prompt panel" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Goblin Mode panel" })).toBeTruthy();
  });
});
