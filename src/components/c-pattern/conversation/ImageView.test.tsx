// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    expect(screen.getByRole("heading", { name: "Image preview" }).className).toContain("sr-only");
    const modalBox = dialog.querySelector(".modal-box");
    expect(modalBox?.className).toContain("p-0");
    expect(modalBox?.className).toContain("bg-transparent");
    expect(modalBox?.className).toContain("shadow-none");
    expect(dialog.querySelector("img")?.className.split(/\s+/)).toContain("w-auto");
    expect(dialog.querySelector("img")?.className).toContain("max-h-[90dvh]");
    expect(dialog.querySelector("img")?.className).toContain("max-w-[90dvw]");
    const closeButton = modalBox?.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]');
    if (!closeButton) throw new Error("Image preview close button not found");
    expect(closeButton.className).toContain("absolute");
    fireEvent.click(closeButton);
    expect(screen.queryByRole("dialog", { name: "Image preview" })).toBeNull();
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
    const dialog = screen.getByRole("dialog", { name: "Image preview" });
    const count = within(dialog).getByText("1 / 2");
    expect(count.className).toContain("absolute");
    expect(within(dialog).queryByText("Previous")).toBeNull();
    expect(within(dialog).queryByText("Next")).toBeNull();
    expect(dialog.querySelector("img")?.className.split(/\s+/)).toContain("w-auto");
    const previousButton = within(dialog).getByRole("button", { name: "Previous" });
    expect(previousButton.className).toContain("h-2/3");
    expect(previousButton.className).toContain("w-16");
    expect(previousButton.className).not.toContain("h-full");
    expect(previousButton.parentElement).toBe(dialog.querySelector("img")?.parentElement);
    expect(dialog.querySelector('.group button[aria-label="Close dialog"]')?.parentElement).toBe(
      previousButton.parentElement,
    );
    expect(count.parentElement).toBe(previousButton.parentElement);
    const previewImage = dialog.querySelector("img");
    if (!previewImage) throw new Error("Image preview image not found");
    Object.defineProperties(previewImage, {
      naturalWidth: { configurable: true, value: 160 },
      naturalHeight: { configurable: true, value: 90 },
    });
    fireEvent.load(previewImage);
    expect(Number.parseFloat(previewImage.style.width)).toBeCloseTo(window.innerWidth * 0.9);
    expect(Number.parseFloat(previewImage.style.height)).toBeCloseTo(window.innerWidth * 0.9 * (90 / 160));
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(screen.getByText("2 / 2")).toBeTruthy();
  });
});
