import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { v2 } from "@/protocol";
import { requestAppServerMethod } from "@/app-server/api";
import {
  invalidateThreadAttachments,
  invalidateThreadConversation,
  invalidateThreadGoal,
  invalidateThreadList,
  invalidateThreadMetadata,
  invalidateThreadQueue,
  upsertThreadInListCaches,
} from "@/app-server/query-invalidation";
import { ensureThreadResumed, markThreadStarted } from "@/app-server/thread-session";
import { archivedThreadListParams } from "./useThreadQueries";
import { readSystemPrompt } from "@/platform/native";

export function useCreateThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadStartParams = {}) => {
      const systemPrompt =
        params.baseInstructions === undefined && typeof readSystemPrompt === "function"
          ? await readSystemPrompt()
          : "";
      const response = await requestAppServerMethod("thread/start", {
        ...params,
        ...(systemPrompt && params.baseInstructions === undefined ? { baseInstructions: systemPrompt } : {}),
      });
      return response.response;
    },
    onSuccess: (response) => {
      const threadId = response.thread?.id;
      if (threadId) {
        markThreadStarted(threadId);
        upsertThreadInListCaches(queryClient, response.thread);
      }
    },
  });
}

export function useForkThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadForkParams) => {
      const response = await requestAppServerMethod("thread/fork", params);
      return response.response;
    },
    onSuccess: (response) => {
      const threadId = response.thread?.id;
      if (threadId) {
        markThreadStarted(threadId);
        upsertThreadInListCaches(queryClient, response.thread);
      }
    },
  });
}

export function useArchiveThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadArchiveParams) => {
      const response = await requestAppServerMethod("thread/archive", params);
      return response.response;
    },
    onSuccess: () => invalidateThreadList(queryClient),
  });
}

export function useUnarchiveThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadUnarchiveParams) => {
      const response = await requestAppServerMethod("thread/unarchive", params);
      return response.response;
    },
    onSuccess: () => invalidateThreadList(queryClient),
  });
}

export function useDeleteThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadDeleteParams) => {
      const response = await requestAppServerMethod("thread/delete", params);
      return response.response;
    },
    onSuccess: () => invalidateThreadList(queryClient),
  });
}

export function useDeleteAllArchivedThreads() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const threadIds: string[] = [];
      let cursor: string | null = null;

      do {
        const response: { response: v2.ThreadListResponse } = await requestAppServerMethod(
          "thread/list",
          archivedThreadListParams(cursor),
        );
        threadIds.push(...response.response.data.map((thread) => thread.id));
        cursor = response.response.nextCursor;
      } while (cursor);

      const uniqueThreadIds = [...new Set(threadIds)];
      await Promise.all(uniqueThreadIds.map((threadId) => requestAppServerMethod("thread/delete", { threadId })));

      return { deletedCount: uniqueThreadIds.length };
    },
    onSuccess: () => invalidateThreadList(queryClient),
  });
}

export function useCompactThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadCompactStartParams) => {
      const response = await requestAppServerMethod("thread/compact/start", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadConversation(queryClient, params.threadId),
  });
}

export function useRenameThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadSetNameParams) => {
      const response = await requestAppServerMethod("thread/name/set", params);
      return response.response;
    },
    onSuccess: (_response, params) => {
      invalidateThreadMetadata(queryClient, params.threadId);
      invalidateThreadList(queryClient);
    },
  });
}

export function useRevertThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadRevertParams) => {
      await ensureThreadResumed(params.threadId);
      const response = await requestAppServerMethod("thread/revert", params);
      return response.response;
    },
    onSuccess: (_response, params) => {
      invalidateThreadConversation(queryClient, params.threadId);
      invalidateThreadList(queryClient);
    },
  });
}

export function useSetThreadGoal() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadGoalSetParams) => {
      const response = await requestAppServerMethod("thread/goal/set", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadGoal(queryClient, params.threadId),
  });
}

export function useClearThreadGoal() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadGoalClearParams) => {
      const response = await requestAppServerMethod("thread/goal/clear", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadGoal(queryClient, params.threadId),
  });
}

export function useAddThreadAttachment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadAttachmentAddParams) => {
      const response = await requestAppServerMethod("thread/attachment/add", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadAttachments(queryClient, params.threadId),
  });
}

export function useRemoveThreadAttachment() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadAttachmentRemoveParams) => {
      const response = await requestAppServerMethod("thread/attachment/remove", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadAttachments(queryClient, params.threadId),
  });
}

export function useUpdateThreadSettings() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadSettingsUpdateParams) => {
      const response = await requestAppServerMethod("thread/settings/update", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadMetadata(queryClient, params.threadId),
  });
}

export function useUpdateThreadQueue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadQueueUpdateParams) => {
      const response = await requestAppServerMethod("thread/queue/update", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadQueue(queryClient, params.threadId),
  });
}

export function useDeleteThreadQueueItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadQueueDeleteParams) => {
      const response = await requestAppServerMethod("thread/queue/delete", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadQueue(queryClient, params.threadId),
  });
}

export function useReorderThreadQueue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadQueueReorderParams) => {
      const response = await requestAppServerMethod("thread/queue/reorder", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadQueue(queryClient, params.threadId),
  });
}

export function useStartThreadQueue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadQueueStartParams) => {
      const response = await requestAppServerMethod("thread/queue/start", params);
      return response.response;
    },
    onSuccess: (_response, params) => invalidateThreadQueue(queryClient, params.threadId),
  });
}
