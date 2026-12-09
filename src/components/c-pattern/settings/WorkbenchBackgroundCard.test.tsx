// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const isTauri = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const readImageFile = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ isTauri }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));
vi.mock("@/platform/native", () => ({ readImageFile }));

import { WorkbenchBackgroundCard } from "./WorkbenchBackgroundCard";

describe("WorkbenchBackgroundCard", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    isTauri.mockReturnValue(true);
    open.mockResolvedValue(null);
    readImageFile.mockResolvedValue("data:image/png;base64,AA==");
  });

  it("validates a chosen image before applying its path", async () => {
    const onImagePathChange = vi.fn();
    open.mockResolvedValue("/workspace/background.png");
    render(<WorkbenchBackgroundCard imagePath={null} onImagePathChange={onImagePathChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose image" }));
    await waitFor(() => expect(onImagePathChange).toHaveBeenCalledWith("/workspace/background.png"));
    expect(readImageFile).toHaveBeenCalledWith("/workspace/background.png");
  });

  it("leaves the image unchanged when selection is cancelled", async () => {
    const onImagePathChange = vi.fn();
    render(<WorkbenchBackgroundCard imagePath={null} onImagePathChange={onImagePathChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose image" }));
    await waitFor(() => expect(open).toHaveBeenCalledOnce());
    expect(onImagePathChange).not.toHaveBeenCalled();
    expect(readImageFile).not.toHaveBeenCalled();
  });

  it("reports an unreadable selected image without applying it", async () => {
    const onImagePathChange = vi.fn();
    open.mockResolvedValue("/workspace/broken.png");
    readImageFile.mockRejectedValue(new Error("unreadable"));
    render(<WorkbenchBackgroundCard imagePath={null} onImagePathChange={onImagePathChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose image" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be selected");
    expect(onImagePathChange).not.toHaveBeenCalled();
  });

  it("reports an unavailable saved image and lets the user remove it", async () => {
    const onImagePathChange = vi.fn();
    readImageFile.mockRejectedValue(new Error("missing"));
    render(<WorkbenchBackgroundCard imagePath="/workspace/missing.png" onImagePathChange={onImagePathChange} />);
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    expect(onImagePathChange).toHaveBeenCalledWith(null);
  });

  it("disables native image selection in a browser", () => {
    isTauri.mockReturnValue(false);
    render(<WorkbenchBackgroundCard imagePath={null} onImagePathChange={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Choose image" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Image selection is available in the Tauri desktop app.")).toBeTruthy();
  });

  it("ignores an error from an image that was removed while loading", async () => {
    let rejectRead: (error: Error) => void = () => undefined;
    readImageFile.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRead = reject;
        }),
    );
    const onImagePathChange = vi.fn();
    const { rerender } = render(
      <WorkbenchBackgroundCard imagePath="/workspace/old.png" onImagePathChange={onImagePathChange} />,
    );
    rerender(<WorkbenchBackgroundCard imagePath={null} onImagePathChange={onImagePathChange} />);
    rejectRead(new Error("old image failed"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
