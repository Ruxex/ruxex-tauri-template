// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PermissionMenu } from "./PermissionMenu";

describe("PermissionMenu", () => {
  afterEach(cleanup);

  it("reports the selected permission mode and closes the menu", () => {
    const onModeChange = vi.fn();
    render(<PermissionMenu disabled={false} mode="ask" onModeChange={onModeChange} />);

    fireEvent.click(screen.getByLabelText("Permission mode"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Full access" }));

    expect(onModeChange).toHaveBeenCalledWith("full-access");
    expect(screen.getByLabelText("Permission mode").closest("details")?.open).toBe(false);
  });

  it("keeps full access ghost-styled with a warning icon", () => {
    render(<PermissionMenu disabled={false} mode="full-access" onModeChange={vi.fn()} />);

    const summary = screen.getByLabelText("Permission mode");
    expect(summary.className).toContain("btn-ghost");
    expect(summary.className).not.toContain("btn-warning");
    expect(summary.querySelector("svg")?.getAttribute("class")).toContain("text-warning");
  });

  it("closes an open menu when clicking outside it", async () => {
    render(<PermissionMenu disabled={false} mode="ask" onModeChange={vi.fn()} />);

    const summary = screen.getByLabelText("Permission mode");
    fireEvent.click(summary);
    await waitFor(() => expect(summary.closest("details")?.open).toBe(true));
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(summary.closest("details")?.open).toBe(false));
  });
});
