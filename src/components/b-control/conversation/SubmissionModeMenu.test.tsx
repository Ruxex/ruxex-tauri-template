// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SubmissionModeMenu } from "./SubmissionModeMenu";

describe("SubmissionModeMenu", () => {
  afterEach(cleanup);

  it("offers only Send before a turn is active", () => {
    render(<SubmissionModeMenu activeTurnId={null} disabled={false} mode="send" onModeChange={vi.fn()} />);

    fireEvent.click(screen.getByLabelText("Submission mode menu"));

    expect(screen.getByRole("menuitem", { name: "Send" })).toHaveProperty("disabled", false);
    expect(screen.queryByRole("menuitem", { name: /Steer/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Queue/ })).toBeNull();
  });

  it("offers the active turn modes and closes after selection", () => {
    const onModeChange = vi.fn();
    render(<SubmissionModeMenu activeTurnId="turn-1" disabled={false} mode="send" onModeChange={onModeChange} />);

    expect(screen.getByLabelText("Submission mode menu").parentElement?.className.split(/\s+/)).toContain(
      "dropdown-top",
    );
    fireEvent.click(screen.getByLabelText("Submission mode menu"));
    expect(screen.queryByRole("menuitem", { name: "Send" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Steer/ })).toHaveProperty("disabled", false);
    expect(screen.getByRole("menuitem", { name: /Queue/ })).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByRole("menuitem", { name: /Queue/ }));

    expect(onModeChange).toHaveBeenCalledWith("queue");
    expect(screen.getByLabelText("Submission mode menu").closest("details")?.open).toBe(false);
  });

  it("keeps the menu closed when the composer is busy", () => {
    render(<SubmissionModeMenu activeTurnId="turn-1" disabled mode="send" onModeChange={vi.fn()} />);

    const summary = screen.getByLabelText("Submission mode menu");
    expect(summary.getAttribute("aria-disabled")).toBe("true");
    expect(summary.className.split(/\s+/)).toContain("opacity-50");
    fireEvent.click(summary);
    expect(summary.closest("details")?.open).toBe(false);
  });
});
