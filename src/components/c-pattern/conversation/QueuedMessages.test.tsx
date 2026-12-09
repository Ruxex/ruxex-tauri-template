// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const useThreadQueue = vi.hoisted(() => vi.fn());
const useUpdateThreadQueue = vi.hoisted(() => vi.fn());
const useDeleteThreadQueueItem = vi.hoisted(() => vi.fn());
vi.mock("@/app-server/hooks", () => ({ useThreadQueue, useUpdateThreadQueue, useDeleteThreadQueueItem }));
import { QueuedMessages } from "./QueuedMessages";

describe("QueuedMessages", () => {
  afterEach(() => {
    cleanup();
    useThreadQueue.mockReset();
    useUpdateThreadQueue.mockReset();
    useDeleteThreadQueueItem.mockReset();
  });
  it("does not render an empty queue", () => {
    useThreadQueue.mockReturnValue({ data: { data: [] } });
    useUpdateThreadQueue.mockReturnValue({ mutateAsync: vi.fn(), isPending: false, error: null });
    useDeleteThreadQueueItem.mockReturnValue({ mutateAsync: vi.fn(), isPending: false, error: null });
    render(<QueuedMessages threadId="thread-1" />);
    expect(screen.queryByRole("region", { name: "Queued messages" })).toBeNull();
  });
  it("renders queued text and image-only submissions", () => {
    useThreadQueue.mockReturnValue({
      data: {
        data: [
          { id: "1", input: [{ type: "text", text: "Check mobile" }] },
          { id: "2", input: [{ type: "image", url: "https://example.com/a.png" }] },
        ],
      },
    });
    useUpdateThreadQueue.mockReturnValue({ mutateAsync: vi.fn(), isPending: false, error: null });
    useDeleteThreadQueueItem.mockReturnValue({ mutateAsync: vi.fn(), isPending: false, error: null });
    render(<QueuedMessages threadId="thread-1" />);
    expect(screen.getByText("Check mobile")).toBeTruthy();
    expect(screen.getByText("Image attachment")).toBeTruthy();
  });
});
