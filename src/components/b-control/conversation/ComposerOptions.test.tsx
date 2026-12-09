// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ComposerOptions } from "./ComposerOptions";

describe("ComposerOptions", () => {
  afterEach(cleanup);

  it("groups attachment, goal mode, and plan mode under the plus button", () => {
    const onAttach = vi.fn();
    const onGoalModeChange = vi.fn();
    render(
      <ComposerOptions
        disabled={false}
        onPlanModeChange={vi.fn()}
        onAttach={onAttach}
        onGoalModeChange={onGoalModeChange}
        planMode={false}
        goalMode={false}
      />,
    );

    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByLabelText("Composer options"));
    expect(screen.getByRole("menuitem", { name: "Attach file" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("menuitem", { name: "Goal mode" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Plan mode" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach file" }));
    expect(onAttach).toHaveBeenCalledTimes(1);
  });

  it("reports goal mode toggles", () => {
    const onGoalModeChange = vi.fn();
    const onPlanModeChange = vi.fn();
    render(
      <ComposerOptions
        disabled={false}
        onPlanModeChange={onPlanModeChange}
        onAttach={vi.fn()}
        planMode={false}
        goalMode={false}
        onGoalModeChange={onGoalModeChange}
      />,
    );

    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));

    expect(onGoalModeChange).toHaveBeenCalledTimes(1);
    expect(onPlanModeChange).not.toHaveBeenCalled();
  });

});
