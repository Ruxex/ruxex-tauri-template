import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useBranding } from "@/app/branding-context";
import { useServerRequestActions } from "@/app/useServerRequestActions";
import { useAppServerEvents, useRetainThreadState, useThreadConversation } from "@/app-server/hooks";
import { mergeConversationItems } from "@/components/c-pattern/conversation/conversation-model";
import { SubagentConversationPaneView } from "./SubagentConversationPaneView";

export function SubagentConversationPane({ threadId }: { threadId: string }) {
  const { t } = useTranslation("conversation");
  const branding = useBranding();
  const conversation = useThreadConversation(threadId);
  const events = useAppServerEvents();
  const liveThread = events.threads[threadId];
  useRetainThreadState(threadId);

  const turns = conversation.data?.turns.data ?? [];
  const items = useMemo(
    () =>
      conversation.data
        ? mergeConversationItems(conversation.data.items.data, liveThread?.items ?? [], liveThread?.status, turns, {
            assistantName: branding?.assistantName,
            translate: t,
          })
        : [],
    [branding?.assistantName, conversation.data, liveThread?.items, liveThread?.status, t, turns],
  );
  const pendingRequests = useMemo(
    () => Object.values(events.pendingServerRequests).filter((request) => request.threadId === threadId),
    [events.pendingServerRequests, threadId],
  );
  const { resolve: onResolve, reject: onReject } = useServerRequestActions();

  if (conversation.isLoading || conversation.isPending) {
    return <SubagentConversationPaneView state="loading" />;
  }

  if (conversation.isError || !conversation.data) {
    return (
      <SubagentConversationPaneView
        state="error"
        retrying={conversation.isFetching}
        onRetry={() => void conversation.resync().catch(() => undefined)}
      />
    );
  }

  const latestTurn = turns.at(-1);
  const liveStatus = liveThread?.status ?? (conversation.data.thread.status.type === "active" ? "running" : undefined);
  const workingTurnId = liveThread?.activeTurnId ?? null;
  const completedTurn =
    liveThread?.completedTurn ??
    (!liveThread?.activeTurnId && latestTurn?.status !== "inProgress" ? (latestTurn ?? null) : null);
  const workingStartedAt = liveThread?.activeTurnId
    ? (turns.find((turn) => turn.id === liveThread.activeTurnId)?.startedAt ?? null)
    : null;

  return (
    <SubagentConversationPaneView
      state="ready"
      timeline={{
        connected: events.connected,
        completedTurn,
        items,
        liveStatus,
        onReject,
        onResolve,
        pendingRequests,
        turns,
        workingStartedAt,
        workingTurnId,
      }}
    />
  );
}
