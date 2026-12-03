// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useThreadGoal = vi.hoisted(() => vi.fn());

const { setGoal, clearGoal } = vi.hoisted(() => ({ setGoal: vi.fn(), clearGoal: vi.fn() }));
vi.mock("@/app-server/hooks", () => ({
  useThreadGoal,
  useSetThreadGoal: () => ({ mutate: setGoal, reset: vi.fn(), isPending: false }),
  useClearThreadGoal: () => ({ mutate: clearGoal, reset: vi.fn(), isPending: false }),
}));

describe("CurrentGoal", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["active", "paused", "blocked", "usageLimited", "budgetLimited"])(
    "supports goal actions for %s",
    async (status) => {
      useThreadGoal.mockReturnValue({ data: { goal: { objective: "Original", status } } });
      const { CurrentGoal } = await import("./CurrentGoal");
      render(<CurrentGoal threadId="thread-1" />);
      fireEvent.click(screen.getByRole("button", { name: status === "active" ? "Pause goal" : "Resume goal" }));
      expect(setGoal).toHaveBeenCalledWith({
        threadId: "thread-1",
        status: status === "active" ? "paused" : "active",
      });
      fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Edit goal" }), { target: { value: "Updated" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(setGoal).toHaveBeenCalledWith({ threadId: "thread-1", objective: "Updated" }, expect.any(Object)),
      );
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete goal" }));
      expect(clearGoal).toHaveBeenCalledWith({ threadId: "thread-1" });
    },
  );

  it("shows the current goal above the composer on the left", async () => {
    useThreadGoal.mockReturnValue({
      data: {
        goal: {
          threadId: "thread-1",
          objective: "Ship the chat redesign",
          status: "active",
          tokenBudget: null,
          tokensUsed: 0,
          timeUsedSeconds: 0,
          createdAt: 0,
          updatedAt: 0,
        },
      },
    });

    const { CurrentGoal } = await import("./CurrentGoal");
    render(<CurrentGoal threadId="thread-1" />);

    const goal = screen.getByRole("region", { name: "Current goal" });
    expect(goal.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex", "justify-start"]));
    expect(screen.getByText("Ship the chat redesign")).toBeTruthy();
  });

  it("does not render when no goal is set", async () => {
    useThreadGoal.mockReturnValue({ data: { goal: null } });

    const { CurrentGoal } = await import("./CurrentGoal");
    render(<CurrentGoal threadId="thread-1" />);

    expect(screen.queryByRole("region", { name: "Current goal" })).toBeNull();
  });

  it("does not render a completed goal", async () => {
    useThreadGoal.mockReturnValue({
      data: {
        goal: {
          threadId: "thread-1",
          objective: "Ship the chat redesign",
          status: "complete",
          tokenBudget: null,
          tokensUsed: 0,
          timeUsedSeconds: 0,
          createdAt: 0,
          updatedAt: 1,
        },
      },
    });

    const { CurrentGoal } = await import("./CurrentGoal");
    render(<CurrentGoal threadId="thread-1" />);

    expect(screen.queryByRole("region", { name: "Current goal" })).toBeNull();
  });
});
