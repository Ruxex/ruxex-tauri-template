// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const readImageFile = vi.hoisted(() => vi.fn());

vi.mock("@/platform/native", () => ({ readImageFile }));

import { ImageView } from "./ImageView";

describe("ImageView", () => {
  afterEach(() => {
    cleanup();
    readImageFile.mockReset();
  });

  it("loads a validated local image as a data URL", async () => {
    readImageFile.mockResolvedValueOnce("data:image/png;base64,AA==");

    render(<ImageView path="/workspace/capture.png" />);

    await waitFor(() => expect(screen.getByRole("img")).toBeTruthy());
    expect(screen.getByRole("img").getAttribute("src")).toBe("data:image/png;base64,AA==");
  });

  it("opens a thumbnail in an enlarged preview", async () => {
    render(<ImageView url="data:image/png;base64,AA==" />);
    fireEvent.click(screen.getByRole("button", { name: "Open image preview" }));
    const dialog = screen.getByRole("dialog", { name: "Image preview" });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Image preview" }).querySelector("span")?.className).toContain("sr-only");
    const modalBox = dialog.querySelector(".modal-box");
    expect(modalBox?.className).toContain("w-[98vw]");
    expect(modalBox?.className).toContain("max-h-[96dvh]");
    expect(dialog.querySelector("img")?.className).toContain("w-full");
    expect(dialog.querySelector("img")?.className).toContain("max-h-[calc(96dvh-10rem)]");
  });

  it("shows a readable error when the native image boundary rejects", async () => {
    readImageFile.mockRejectedValueOnce(new Error("path is outside workspace"));

    render(<ImageView path="/tmp/secret.png" />);

    await waitFor(() => expect(screen.getByText("path is outside workspace")).toBeTruthy());
  });

  it("ignores a stale local image response after the path changes", async () => {
    let finishFirst: (value: string) => void = () => {};
    readImageFile
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValueOnce("data:image/png;base64,SECOND");
    const { rerender } = render(<ImageView path="/workspace/first.png" />);
    rerender(<ImageView path="/workspace/second.png" />);
    await waitFor(() => expect(screen.getByRole("img").getAttribute("src")).toBe("data:image/png;base64,SECOND"));
    await act(async () => finishFirst("data:image/png;base64,FIRST"));
    expect(screen.getByRole("img").getAttribute("src")).toBe("data:image/png;base64,SECOND");
  });

  it("rejects unsupported remote image URLs", () => {
    render(<ImageView url="http://example.com/image.png" />);
    expect(screen.getByText("This image source is not allowed.")).toBeTruthy();
    expect(readImageFile).not.toHaveBeenCalled();
  });
});

describe("ImageGallery", () => {
  afterEach(cleanup);
  it("shows consecutive thumbnails and navigates the enlarged images", async () => {
    const { ImageGallery } = await import("./ImageView");
    render(<ImageGallery images={[{ url: "data:image/png;base64,AA==" }, { url: "data:image/png;base64,BB==" }]} />);
    const thumbnails = screen.getAllByRole("button", { name: "Open image preview" });
    expect(thumbnails).toHaveLength(2);
    fireEvent.click(thumbnails[0]);
    expect(screen.getByText("1 / 2")).toBeTruthy();
    const nextButtons = screen.getAllByRole("button", { name: "Next" });
    expect(nextButtons).toHaveLength(2);
    fireEvent.click(nextButtons[0]);
    expect(screen.getByText("2 / 2")).toBeTruthy();
  });
});
