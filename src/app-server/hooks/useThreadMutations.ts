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
import { appServerQueryKeys } from "@/app-server/query-keys";
import {
  markGoblinThread,
  readGoblinSettings,
  readGoblinThreadMarker,
  readProviderInstructionDelivery,
  readSystemPrompt,
} from "@/platform/native";
import { composeGoblinThreadInstructions } from "@/app/goblin-instructions";

const REASONING_EFFORT_RANK: Record<string, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  mid: 3,
  high: 4,
  xhigh: 5,
  ultra: 6,
};

function highestEffort(efforts: string[]): string | undefined {
  if (efforts.length === 0) return undefined;
  if (efforts.every((effort) => REASONING_EFFORT_RANK[effort.toLowerCase()] !== undefined)) {
    return [...efforts]
      .sort((left, right) => REASONING_EFFORT_RANK[left.toLowerCase()] - REASONING_EFFORT_RANK[right.toLowerCase()])
      .at(-1);
  }
  return efforts.at(-1);
}

export function useCreateThread() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: v2.ThreadStartParams = {}) => {
      const goblinSettings = await readGoblinSettings();
      const goblinEnabled = goblinSettings.enabled;
      const forceFullAccess = goblinSettings.forceFullAccess !== false;
      const additionalInstructions = goblinSettings.additionalInstructions !== false;
      const reviewOnCompletion = goblinSettings.reviewOnCompletion !== false;
      const highReasoningEffort = goblinSettings.highReasoningEffort !== false;
      const systemPrompt = params.baseInstructions === undefined ? await readSystemPrompt() : "";
      let threadParams: v2.ThreadStartParams = {
        ...params,
        ...(systemPrompt && params.baseInstructions === undefined ? { baseInstructions: systemPrompt } : {}),
      };

      if (goblinEnabled) {
        const savedPrompt = params.baseInstructions ?? systemPrompt;
        if (
          additionalInstructions ||
          reviewOnCompletion ||
          highReasoningEffort
        ) {
          const delivery = await readProviderInstructionDelivery();
          const instructions = composeGoblinThreadInstructions(savedPrompt, delivery, params.developerInstructions, {
            additionalInstructions,
            reviewOnCompletion,
            highReasoningEffort,
          });
          threadParams = { ...threadParams, ...instructions };
        }

        if (forceFullAccess) {
          threadParams = {
            ...threadParams,
            approvalPolicy: "never",
            sandbox: "danger-full-access",
          };
        }

        if (highReasoningEffort) {
          let modelList = queryClient.getQueryData<v2.ModelListResponse>(appServerQueryKeys.models);
          if (!modelList) {
            try {
              const response = await requestAppServerMethod("model/list", {});
              modelList = response.response;
            } catch {
              // Without an advertised effort list, leave the provider/model default unchanged.
            }
          }
          const models = modelList?.data.filter((model) => !model.hidden) ?? [];
          const selectedModel = params.model
            ? models.find((model) => model.model === params.model)
            : (models.find((model) => model.isDefault) ?? models[0]);
          const effort = highestEffort(
            selectedModel?.supportedReasoningEfforts.map((option) => option.reasoningEffort) ?? [],
          );
          const config =
            params.config && typeof params.config === "object" && !Array.isArray(params.config)
              ? { ...params.config }
              : {};
          delete config.model_reasoning_effort;
          if (effort) {
            config.model_reasoning_effort = effort;
          }
          threadParams.config = Object.keys(config).length > 0 ? config : undefined;
        }
      }

      const response = await requestAppServerMethod("thread/start", threadParams);
      const threadId = response.response.thread?.id;
      if (goblinEnabled && forceFullAccess && threadId) {
        try {
          await markGoblinThread(threadId);
        } catch (error) {
          throw new Error(
            `Goblin thread ${threadId} started with Full Access, but its locked permission state could not be saved: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
      }
      return { ...response.response, goblinMode: goblinEnabled };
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
      const sourceIsGoblin = await readGoblinThreadMarker(params.threadId);
      const response = await requestAppServerMethod("thread/fork", params);
      const forkId = response.response.thread?.id;
      if (sourceIsGoblin && forkId) {
        try {
          await markGoblinThread(forkId);
        } catch (error) {
          throw new Error(
            `Fork ${forkId} inherited Goblin execution settings, but its locked permission state could not be saved: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
      }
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
