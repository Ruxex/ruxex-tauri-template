// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useThreadConversation = vi.hoisted(() => vi.fn());
vi.mock("@/app-server/hooks", () => ({ useThreadConversation }));
import { SubagentDetail } from "./SubagentDetail";

describe("SubagentDetail", () => {
  afterEach(() => {
    cleanup();
    useThreadConversation.mockReset();
  });
  it("shows loading and allows returning to the list", () => {
    useThreadConversation.mockReturnValue({ isLoading: true });
    const onBack = vi.fn();
    render(<SubagentDetail threadId="child" onBack={onBack} />);
    expect(screen.getByText("Loading subagent…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to subagents" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
  it("shows a failure when the thread cannot be loaded", () => {
    useThreadConversation.mockReturnValue({ isLoading: false, isPending: false, isError: true });
    render(<SubagentDetail threadId="child" onBack={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("Unable to load this subagent");
  });
  it("shows the loaded thread name and messages", () => {
    useThreadConversation.mockReturnValue({
      isLoading: false,
      isPending: false,
      isError: false,
      data: {
        thread: { name: "Review helper" },
        items: { data: [] },
      },
    });
    render(<SubagentDetail threadId="child" onBack={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Review helper" })).toBeTruthy();
  });
});
