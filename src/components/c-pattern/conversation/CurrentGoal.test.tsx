// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
      if (status === "paused") {
        expect(screen.queryByText("Paused")).toBeNull();
        expect(screen.getByRole("img", { name: "Paused" })).toBeTruthy();
      }
      fireEvent.click(screen.getByRole("button", { name: status === "active" ? "Pause goal" : "Resume goal" }));
      expect(setGoal).toHaveBeenCalledWith({
        threadId: "thread-1",
        status: status === "active" ? "paused" : "active",
      });
      fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));
      const editField = screen.getByRole("textbox", { name: "Edit goal" });
      expect(editField.closest("label")?.querySelector(".sr-only")).toBeTruthy();
      expect(editField.closest("label")?.querySelector(".label-text")).toBeNull();
      fireEvent.change(editField, { target: { value: "Updated" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(setGoal).toHaveBeenCalledWith({ threadId: "thread-1", objective: "Updated" }, expect.any(Object)),
      );
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      fireEvent.click(screen.getByRole("button", { name: "Delete goal" }));
      const dialog = screen.getByRole("dialog", { name: "Delete goal" });
      expect(dialog.textContent).not.toContain("Original");
      expect(clearGoal).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete goal" }));
      expect(clearGoal).toHaveBeenCalledWith({ threadId: "thread-1" });
    },
  );

  it("keeps the goal when deletion is canceled", async () => {
    useThreadGoal.mockReturnValue({ data: { goal: { objective: "Original", status: "active" } } });
    const { CurrentGoal } = await import("./CurrentGoal");
    render(<CurrentGoal threadId="thread-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Delete goal" }));
    const dialog = screen.getByRole("dialog", { name: "Delete goal" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(clearGoal).not.toHaveBeenCalled();
    expect(screen.getByText("Original")).toBeTruthy();
  });

  it("truncates long goals and reveals the full objective on hover or focus", async () => {
    const objective = "Plan the next milestone carefully. ".repeat(8);
    useThreadGoal.mockReturnValue({ data: { goal: { objective, status: "active" } } });
    const { CurrentGoal } = await import("./CurrentGoal");
    const { container } = render(<CurrentGoal threadId="thread-1" />);

    const preview = screen.getByText(`${Array.from(objective).slice(0, 120).join("")}…`);
    expect(preview.getAttribute("aria-hidden")).toBe("true");
    expect(preview.closest("p")?.getAttribute("tabindex")).toBe("0");
    expect(preview.closest("p")?.querySelector(".sr-only")?.textContent).toBe(objective);
    expect(container.querySelector('[role="tooltip"]')?.textContent).toBe(objective);
  });

  it("hides the flag while editing and aligns the edit actions to the right", async () => {
    useThreadGoal.mockReturnValue({ data: { goal: { objective: "Original", status: "active" } } });
    const { CurrentGoal } = await import("./CurrentGoal");
    const { container } = render(<CurrentGoal threadId="thread-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));

    const goal = screen.getByRole("region", { name: "Current goal" });
    expect(goal.querySelector("svg")).toBeNull();
    expect(container.querySelector("form > div")?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["flex", "justify-end"]),
    );
  });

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
    expect(goal.querySelector("article > div")?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["flex", "items-center"]),
    );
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
