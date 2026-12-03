// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetThreadSessionState } from "@/app-server/thread-session";

const requestAppServerMethod = vi.hoisted(() => vi.fn());
const readSystemPrompt = vi.hoisted(() => vi.fn());
const readGoblinSettings = vi.hoisted(() => vi.fn());
const readGoblinThreadMarker = vi.hoisted(() => vi.fn());
const readProviderInstructionDelivery = vi.hoisted(() => vi.fn());
const markGoblinThread = vi.hoisted(() => vi.fn());

vi.mock("@/app-server/api", () => ({ requestAppServerMethod }));
vi.mock("@/app-server/runtime", () => ({ isDesktopRuntime: true }));
vi.mock("@/platform/native", () => ({
  markGoblinThread,
  readGoblinSettings,
  readGoblinThreadMarker,
  readProviderInstructionDelivery,
  readSystemPrompt,
}));

function createWrapper(
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  return function TestWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("thread mutation hooks", () => {
  beforeEach(() => {
    resetThreadSessionState();
    requestAppServerMethod.mockReset();
    readSystemPrompt.mockReset().mockResolvedValue("");
    readGoblinSettings.mockReset().mockResolvedValue({ enabled: false });
    readGoblinThreadMarker.mockReset().mockResolvedValue(false);
    readProviderInstructionDelivery.mockReset().mockResolvedValue("baseInstructions");
    markGoblinThread.mockReset().mockResolvedValue(undefined);
    requestAppServerMethod.mockResolvedValue({ response: { ok: true } });
  });

  it.each([
    ["thread/start", "useCreateThread", {}],
    ["thread/fork", "useForkThread", { threadId: "thread-1", excludeTurns: true }],
    ["thread/archive", "useArchiveThread", { threadId: "thread-1" }],
    ["thread/unarchive", "useUnarchiveThread", { threadId: "thread-1" }],
    ["thread/delete", "useDeleteThread", { threadId: "thread-1" }],
    ["thread/compact/start", "useCompactThread", { threadId: "thread-1" }],
    ["thread/name/set", "useRenameThread", { threadId: "thread-1", name: "Renamed" }],
    ["thread/revert", "useRevertThread", { threadId: "thread-1", beforeTurnId: "turn-1" }],
    ["thread/goal/set", "useSetThreadGoal", { threadId: "thread-1", objective: "Ship safely" }],
    ["thread/goal/clear", "useClearThreadGoal", { threadId: "thread-1" }],
    [
      "thread/attachment/add",
      "useAddThreadAttachment",
      {
        threadId: "thread-1",
        attachmentType: "image",
        identityKey: "image-1",
        payload: { dataUrl: "data:image/png;base64,AA==" },
      },
    ],
    [
      "thread/attachment/remove",
      "useRemoveThreadAttachment",
      {
        threadId: "thread-1",
        attachmentType: "image",
        identityKey: "image-1",
      },
    ],
    ["thread/settings/update", "useUpdateThreadSettings", { threadId: "thread-1", model: "ruxex" }],
    [
      "thread/queue/update",
      "useUpdateThreadQueue",
      {
        threadId: "thread-1",
        queuedSubmissionId: "queued-1",
        input: [],
      },
    ],
    [
      "thread/queue/delete",
      "useDeleteThreadQueueItem",
      {
        threadId: "thread-1",
        queuedSubmissionId: "queued-1",
      },
    ],
    [
      "thread/queue/reorder",
      "useReorderThreadQueue",
      {
        threadId: "thread-1",
        queuedSubmissionIds: ["queued-1"],
      },
    ],
    ["thread/queue/start", "useStartThreadQueue", { threadId: "thread-1", queuedSubmissionId: "queued-1" }],
  ] as const)("maps %s to the App Server request", async (method, hookName, params) => {
    const hooks = await import("./useThreadMutations");
    const hook = hooks[hookName] as () => {
      mutateAsync: (value: never) => Promise<unknown>;
    };
    const { result } = renderHook(() => hook(), { wrapper: createWrapper() });

    await act(async () => result.current.mutateAsync(params as never));

    expect(requestAppServerMethod).toHaveBeenCalledWith(method, params);
  });

  it("deletes every archived thread across pages only once", async () => {
    requestAppServerMethod.mockImplementation(async (method: string, params: { cursor?: string }) => {
      if (method === "thread/list") {
        return {
          response: params.cursor
            ? {
                data: [{ id: "thread-2" }, { id: "thread-1" }],
                nextCursor: null,
              }
            : {
                data: [{ id: "thread-1" }],
                nextCursor: "cursor-next",
              },
        };
      }
      return { response: {} };
    });
    const { useDeleteAllArchivedThreads } = await import("./useThreadMutations");
    const { result } = renderHook(() => useDeleteAllArchivedThreads(), {
      wrapper: createWrapper(),
    });

    await expect(act(async () => result.current.mutateAsync())).resolves.toEqual({ deletedCount: 2 });

    expect(requestAppServerMethod).toHaveBeenCalledWith("thread/delete", {
      threadId: "thread-1",
    });
    expect(requestAppServerMethod).toHaveBeenCalledWith("thread/delete", {
      threadId: "thread-2",
    });
  });

  it("uses the server response as the mutation result", async () => {
    const response = { thread: { id: "thread-1" } };
    requestAppServerMethod.mockResolvedValueOnce({ response });
    const { useCreateThread } = await import("./useThreadMutations");
    const { result } = renderHook(() => useCreateThread(), {
      wrapper: createWrapper(),
    });

    await expect(act(async () => result.current.mutateAsync({}))).resolves.toEqual({
      ...response,
      goblinMode: false,
    });
  });

  it("applies the saved system prompt to new threads", async () => {
    readSystemPrompt.mockResolvedValue("Keep responses concise.");
    const { useCreateThread } = await import("./useThreadMutations");
    const { result } = renderHook(() => useCreateThread(), {
      wrapper: createWrapper(),
    });

    await act(async () => result.current.mutateAsync({ cwd: "/workspace" }));

    expect(requestAppServerMethod).toHaveBeenCalledWith("thread/start", {
      cwd: "/workspace",
      baseInstructions: "Keep responses concise.",
    });
  });

  it("keeps explicit base instructions when starting a thread", async () => {
    const { useCreateThread } = await import("./useThreadMutations");
    const { result } = renderHook(() => useCreateThread(), {
      wrapper: createWrapper(),
    });

    await act(async () => result.current.mutateAsync({ baseInstructions: "Use this prompt." }));

    expect(readSystemPrompt).not.toHaveBeenCalled();
    expect(requestAppServerMethod).toHaveBeenCalledWith("thread/start", {
      baseInstructions: "Use this prompt.",
    });
  });

  it("does not resume a newly created thread before its first turn", async () => {
    requestAppServerMethod.mockResolvedValueOnce({
      response: { thread: { id: "thread-new" } },
    });
    const { useCreateThread } = await import("./useThreadMutations");
    const { result } = renderHook(() => useCreateThread(), {
      wrapper: createWrapper(),
    });

    await act(async () => result.current.mutateAsync({}));

    const { ensureThreadResumed } = await import("@/app-server/thread-session");
    await ensureThreadResumed("thread-new");

    expect(requestAppServerMethod).toHaveBeenCalledTimes(1);
    expect(requestAppServerMethod).toHaveBeenCalledWith("thread/start", {});
  });

  it("resumes a thread before reverting its history", async () => {
    const { useRevertThread } = await import("./useThreadMutations");
    const { result } = renderHook(() => useRevertThread(), {
      wrapper: createWrapper(),
    });

    await act(async () =>
      result.current.mutateAsync({
        threadId: "thread-1",
        beforeTurnId: "turn-1",
      }),
    );

    expect(requestAppServerMethod).toHaveBeenNthCalledWith(1, "thread/resume", {
      threadId: "thread-1",
      excludeTurns: true,
    });
    expect(requestAppServerMethod).toHaveBeenNthCalledWith(2, "thread/revert", {
      threadId: "thread-1",
      beforeTurnId: "turn-1",
    });
  });

  it("invalidates the thread list after archiving", async () => {
    const { useArchiveThread } = await import("./useThreadMutations");
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useArchiveThread(), {
      wrapper: createWrapper(client),
    });

    await act(async () => result.current.mutateAsync({ threadId: "thread-1" }));

    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["app-server", "threads"],
    });
  });

  it("invalidates the thread list after deleting", async () => {
    const { useDeleteThread } = await import("./useThreadMutations");
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useDeleteThread(), {
      wrapper: createWrapper(client),
    });

    await act(async () => result.current.mutateAsync({ threadId: "thread-1" }));

    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["app-server", "threads"],
    });
  });

  it("invalidates the thread conversation after compacting", async () => {
    const { useCompactThread } = await import("./useThreadMutations");
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCompactThread(), {
      wrapper: createWrapper(client),
    });

    await act(async () => result.current.mutateAsync({ threadId: "thread-1" }));

    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["app-server", "thread", "thread-1", "conversation"],
    });
  });

  it("invalidates only the thread goal query after updating the goal", async () => {
    const { useSetThreadGoal } = await import("./useThreadMutations");
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useSetThreadGoal(), {
      wrapper: createWrapper(client),
    });

    await act(async () =>
      result.current.mutateAsync({
        threadId: "thread-1",
        objective: "Ship safely",
      }),
    );

    expect(invalidateQueries).toHaveBeenCalledOnce();
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["app-server", "thread", "thread-1", "goal"],
    });
  });

  it("does not invalidate after a failed rename", async () => {
    requestAppServerMethod.mockRejectedValueOnce(new Error("thread unavailable"));
    const { useRenameThread } = await import("./useThreadMutations");
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const invalidateQueries = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useRenameThread(), {
      wrapper: createWrapper(client),
    });

    await expect(
      act(async () =>
        result.current.mutateAsync({
          threadId: "thread-1",
          name: "Renamed",
        }),
      ),
    ).rejects.toThrow("thread unavailable");

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateQueries).not.toHaveBeenCalled();
  });
});
