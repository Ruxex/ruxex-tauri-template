// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AttachmentPreview } from "./AttachmentPreview";

describe("AttachmentPreview", () => {
  afterEach(cleanup);

  it("shows a named generic file and removes it through an accessible button", () => {
    const onRemove = vi.fn();
    render(
      <AttachmentPreview
        attachment={{ path: "/tmp/report.pdf", name: "report.pdf", isImage: false }}
        disabled={false}
        onRemove={onRemove}
      />,
    );

    expect(screen.getByRole("group", { name: "Selected attachment: report.pdf" })).toBeTruthy();
    expect(screen.getByText("report.pdf")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove attachment report.pdf" }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it("shows an image thumbnail while preserving the filename as its accessible name", () => {
    render(
      <AttachmentPreview
        attachment={{
          path: "/tmp/diagram.png",
          name: "diagram.png",
          isImage: true,
          previewUrl: "data:image/png;base64,AA==",
        }}
        disabled={false}
        onRemove={() => undefined}
      />,
    );

    expect(screen.getByRole("img", { name: "Selected attachment: diagram.png" }).getAttribute("src")).toBe(
      "data:image/png;base64,AA==",
    );
  });
});
