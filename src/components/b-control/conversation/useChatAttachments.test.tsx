// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const chooseChatAttachmentPaths = vi.hoisted(() => vi.fn());
const storeChatAttachment = vi.hoisted(() => vi.fn());
const readImageFile = vi.hoisted(() => vi.fn());

vi.mock("@/platform/chat-attachments", () => ({ chooseChatAttachmentPaths, storeChatAttachment }));
vi.mock("@/platform/native", () => ({ readImageFile }));

import { useChatAttachments, type PreparedChatAttachments } from "./useChatAttachments";

afterEach(() => {
  cleanup();
  chooseChatAttachmentPaths.mockReset();
  storeChatAttachment.mockReset();
  readImageFile.mockReset();
});

describe("useChatAttachments", () => {
  it("keeps images as image inputs and stores other files relative to the thread workspace", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/diagram.png", "/tmp/report.pdf"]);
    readImageFile.mockResolvedValueOnce("data:image/png;base64,AA==");
    storeChatAttachment.mockResolvedValueOnce(".ruxex/attachments/unique-report.pdf");
    const { result } = renderHook(useChatAttachments);

    await act(async () => result.current.chooseFiles());
    const prepared: { value?: PreparedChatAttachments } = {};
    await act(async () => {
      prepared.value = await result.current.prepareInputs("/workspace/project");
    });

    expect(prepared.value).toEqual({
      imageInputs: [{ type: "image", url: "data:image/png;base64,AA==" }],
      attachedFilePaths: [".ruxex/attachments/unique-report.pdf"],
    });
    expect(storeChatAttachment).toHaveBeenCalledWith("/workspace/project", "/tmp/report.pdf");
  });

  it("retains separate files with the same basename", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce([
      "/tmp/one/report.pdf",
      "/tmp/two/report.pdf",
    ]);
    storeChatAttachment
      .mockResolvedValueOnce(".ruxex/attachments/one-report.pdf")
      .mockResolvedValueOnce(".ruxex/attachments/two-report.pdf");
    const { result } = renderHook(useChatAttachments);

    await act(async () => result.current.chooseFiles());
    const prepared: { value?: PreparedChatAttachments } = {};
    await act(async () => {
      prepared.value = await result.current.prepareInputs("/workspace/project");
    });

    expect(prepared.value?.attachedFilePaths).toEqual([
      ".ruxex/attachments/one-report.pdf",
      ".ruxex/attachments/two-report.pdf",
    ]);
  });

  it("removes only the selected file before preparing inputs", async () => {
    const { result } = renderHook(useChatAttachments);
    act(() => result.current.addFiles(["/tmp/keep.txt", "/tmp/remove.txt"]));
    act(() => result.current.removeFile("/tmp/remove.txt"));
    storeChatAttachment.mockResolvedValueOnce(".ruxex/attachments/keep.txt");
    const prepared: { value?: PreparedChatAttachments } = {};
    await act(async () => {
      prepared.value = await result.current.prepareInputs("/workspace/project");
    });

    expect(prepared.value?.attachedFilePaths).toEqual([".ruxex/attachments/keep.txt"]);
    expect(storeChatAttachment).toHaveBeenCalledTimes(1);
  });

  it("refuses to store a non-image when the thread has no working directory", async () => {
    const { result } = renderHook(useChatAttachments);
    act(() => result.current.addFiles(["/tmp/report.pdf"]));

    await act(async () => {
      await expect(result.current.prepareInputs(null)).rejects.toThrow();
    });
    expect(result.current.attachmentError).toBeTruthy();
    expect(storeChatAttachment).not.toHaveBeenCalled();
    expect(result.current.attachments).toHaveLength(1);
  });

  it("keeps the selected file and exposes a native copy error for retry", async () => {
    const { result } = renderHook(useChatAttachments);
    act(() => result.current.addFiles(["/tmp/report.pdf"]));
    storeChatAttachment.mockRejectedValueOnce(new Error("workspace is read-only"));

    await act(async () => {
      await expect(result.current.prepareInputs("/workspace/project")).rejects.toThrow("workspace is read-only");
    });

    expect(result.current.attachmentError).toContain("workspace is read-only");
    expect(result.current.attachments).toHaveLength(1);
  });
});
