import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBranding } from "@/app/branding-context";
import { useConversationWorkspaceIntegrations } from "@/app/useConversationWorkspaceIntegrations";
import { useServerRequestActions } from "@/app/useServerRequestActions";
import type { LiveConversationItem } from "@/app-server/event-reducer";
import { clearThreadLiveItems } from "@/app-server/event-store";
import {
  useAllThreadList,
  useAppServerEvents,
  useRetainThreadState,
  useRevertThread,
  useSendMessage,
  useSubagentThreadList,
  useThreadConversation,
  useThreadTokenUsage,
} from "@/app-server/hooks";
import { ChatActivityTimeline } from "@/components/c-pattern/chats/ChatActivityTimeline";
import { buildSubagentRows } from "@/components/c-pattern/thread-summary/subagent-model";
import { ThreadSummaryPanel } from "@/components/c-pattern/thread-summary/ThreadSummaryPanel";
import { useGitDiffSummary } from "@/platform/git-diff";
import { Composer } from "../../c-pattern/conversation/Composer";
import { ConversationMinimap } from "../../c-pattern/conversation/ConversationMinimap";
import { CurrentGoal } from "../../c-pattern/conversation/CurrentGoal";
import {
  buildUserTextInput,
  type ConversationViewItem,
  mergeConversationItems,
} from "../../c-pattern/conversation/conversation-model";
import { QueuedMessages } from "../../c-pattern/conversation/QueuedMessages";
import { useComposerActions } from "../../c-pattern/conversation/useComposerActions";
import { ConversationWorkspaceState, ConversationWorkspaceView } from "./ConversationWorkspaceView";

const EMPTY_LIVE_ITEMS: LiveConversationItem[] = [];

export function ConversationWorkspace({
  threadId,
  onOpenThreadDiff,
  onOpenThreadTerminal,
  onOpenThreadExplorer,
  onOpenSubagent,
}: {
  threadId: string;
  onOpenThreadDiff?: (target: { threadId: string; workspace: string; selectedPath?: string }) => void;
  onOpenThreadTerminal?: (target: { threadId: string; cwd: string | null }) => void;
  onOpenThreadExplorer?: (target: { threadId: string; workspace: string }) => void;
  onOpenSubagent?: (target: { threadId: string; label: string }) => void;
}) {
  const { t } = useTranslation("conversation");

  const branding = useBranding();
  const timelineRef = useRef<HTMLElement | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const scrollToBottom = useCallback(() => {
    const timeline = timelineRef.current;
    const scrollContainer = timeline?.closest<HTMLElement>("[data-conversation-scroll]") ?? timeline;
    if (!scrollContainer) return;
    if (typeof scrollContainer.scrollTo === "function") {
      scrollContainer.scrollTo({ behavior: "smooth", top: scrollContainer.scrollHeight });
    } else {
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
    }
  }, []);
  const conversation = useThreadConversation(threadId);
  const composerActions = useComposerActions(threadId);
  const tokenUsageQuery = useThreadTokenUsage(threadId);
  const gitDiffQuery = useGitDiffSummary(conversation.data?.thread.cwd ?? null);
  const workspacePath = conversation.data?.thread.cwd ?? null;
  const integrations = useConversationWorkspaceIntegrations(threadId, conversation.data?.thread.cwd);
  const handleOpenTurnDiffFile = useCallback(
    (selectedPath: string) => {
      if (workspacePath) onOpenThreadDiff?.({ threadId, workspace: workspacePath, selectedPath });
    },
    [onOpenThreadDiff, threadId, workspacePath],
  );
  const events = useAppServerEvents();
  const [isRecovering, setIsRecovering] = useState(false);
  const wasConnected = useRef(events.connected);
  const laggedEventCount = events.resynchronizing && events.connected ? events.skippedEvents : 0;
  useRetainThreadState(threadId);
  const revertThread = useRevertThread();
  const sendMessage = useSendMessage();
  const liveThread = events.threads[threadId];
  const tokenUsage = liveThread?.tokenUsage ?? tokenUsageQuery.data ?? null;
  const subagentThreadList = useSubagentThreadList(threadId);
  const subagentDescendantList = useAllThreadList({
    ancestorThreadId: threadId,
    archived: false,
    sortKey: "updated_at",
    sortDirection: "desc",
  });
  const subagentThreadIds = useMemo(
    () => new Set((subagentDescendantList.data?.data ?? []).map((thread) => thread.id)),
    [subagentDescendantList.data?.data],
  );
  const subagents = useMemo(
    () =>
      buildSubagentRows(
        subagentThreadList.data?.data ?? [],
        events.threads,
        Object.values(events.pendingServerRequests),
        t,
        {
          history: conversation.data?.items.data,
          live: liveThread?.items,
          parentUpdatedAt: conversation.data?.thread.updatedAt ?? liveThread?.lastActivityAt,
        },
      ),
    [
      events.pendingServerRequests,
      events.threads,
      conversation.data?.items.data,
      conversation.data?.thread.updatedAt,
      liveThread?.items,
      liveThread?.lastActivityAt,
      subagentThreadList.data?.data,
      t,
    ],
  );
  const subagentDescendants = useMemo(
    () =>
      buildSubagentRows(
        subagentDescendantList.data?.data ?? [],
        events.threads,
        Object.values(events.pendingServerRequests),
        t,
      ),
    [events.pendingServerRequests, events.threads, subagentDescendantList.data?.data, t],
  );
  const subagentRequestSourceLabels = useMemo(
    () => new Map(subagentDescendants.map((subagent) => [subagent.threadId, subagent.label])),
    [subagentDescendants],
  );
  const liveItems = liveThread?.items ?? EMPTY_LIVE_ITEMS;
  const turnDiffs = liveThread?.turnDiffs;
  const liveItemsRef = useRef(liveItems);
  liveItemsRef.current = liveItems;
  const liveStatus = liveThread?.status;

  // biome-ignore lint/correctness/useExhaustiveDependencies: These values intentionally trigger scroll reset on thread and loading-state changes.
  useLayoutEffect(() => {
    const scrollContainer = timelineRef.current?.closest<HTMLElement>("[data-conversation-scroll]");
    if (scrollContainer) {
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
    }
  }, [conversation.isLoading, conversation.isPending, threadId]);

  const authoritativeItems = conversation.data?.items.data;
  const turns = conversation.data?.turns.data;
  const latestTurn = turns?.at(-1);
  const workingTurnId = liveThread?.activeTurnId ?? null;
  const escapeInterruptTurnId = useRef<string | null>(null);
  const handleWorkspaceKeyDown = useCallback(
    (event: globalThis.KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        (event.target instanceof Element && event.target.closest("dialog[open], [role='dialog'][aria-modal='true']"))
      ) {
        return;
      }

      if (event.defaultPrevented) return;

      const focusedEditor =
        event.target instanceof HTMLElement
          ? event.target.closest<HTMLElement>("textarea, input, [contenteditable='true']")
          : null;
      if (focusedEditor) {
        event.preventDefault();
        focusedEditor.blur();
        return;
      }

      if (!events.connected || !workingTurnId) return;

      event.preventDefault();
      if (event.repeat || escapeInterruptTurnId.current === workingTurnId) return;

      escapeInterruptTurnId.current = workingTurnId;
      void composerActions.interrupt(workingTurnId).catch(() => {
        escapeInterruptTurnId.current = null;
      });
    },
    [composerActions.interrupt, events.connected, workingTurnId],
  );
  useEffect(() => {
    document.addEventListener("keydown", handleWorkspaceKeyDown);
    return () => document.removeEventListener("keydown", handleWorkspaceKeyDown);
  }, [handleWorkspaceKeyDown]);
  const workingStartedAt = liveThread?.activeTurnId
    ? (turns?.find((turn) => turn.id === liveThread.activeTurnId)?.startedAt ?? null)
    : null;
  const completedTurn =
    liveThread?.completedTurn ??
    (!liveThread?.activeTurnId && latestTurn?.status !== "inProgress" ? (latestTurn ?? null) : null);
  const items = useMemo(
    () =>
      authoritativeItems && turns
        ? mergeConversationItems(authoritativeItems, liveItems, liveStatus, turns, {
            preferAuthoritative: isRecovering,
            assistantName: branding?.assistantName,
            translate: t,
          })
        : [],
    [authoritativeItems, branding?.assistantName, isRecovering, liveItems, liveStatus, turns, t],
  );
  const pendingRequests = useMemo(
    () =>
      Object.values(events.pendingServerRequests ?? {}).filter(
        (request) =>
          request.threadId === threadId || (request.threadId !== null && subagentThreadIds.has(request.threadId)),
      ),
    [events.pendingServerRequests, subagentThreadIds, threadId],
  );
  const pendingUserInputRequests = useMemo(
    () =>
      pendingRequests.filter(
        (request) => request.threadId === threadId && request.request.method === "item/tool/requestUserInput",
      ),
    [pendingRequests, threadId],
  );

  useEffect(() => {
    const reconnected = !wasConnected.current && events.connected && events.lastError !== null;
    const streamLagged = laggedEventCount > 0;
    wasConnected.current = events.connected;
    if (!reconnected && !streamLagged) {
      return;
    }
    let cancelled = false;
    const staleLiveItems = new Set(liveItemsRef.current);
    setIsRecovering(true);
    void conversation
      .resync()
      .then(() => {
        if (cancelled) {
          return;
        }
        clearThreadLiveItems(threadId, staleLiveItems);
        setIsRecovering(false);
      })
      .catch(() => {
        if (!cancelled) {
          setIsRecovering(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [conversation.resync, events.connected, events.lastError, laggedEventCount, threadId]);

  const handleEdit = useCallback(
    async function handleEdit(item: ConversationViewItem, editedText: string): Promise<void> {
      if (item.type !== "userMessage" || !editedText.trim()) {
        return;
      }
      await revertThread.mutateAsync({
        threadId,
        beforeTurnId: item.turnId,
      });
      await sendMessage.mutateAsync({
        threadId,
        input: [buildUserTextInput(editedText)],
        model: conversation.data?.thread.model ?? null,
        effort: conversation.data?.thread.reasoningEffort ?? null,
        turnTrigger: null,
      });
    },
    [
      conversation.data?.thread.model,
      conversation.data?.thread.reasoningEffort,
      revertThread.mutateAsync,
      sendMessage.mutateAsync,
      threadId,
    ],
  );

  const { resolve: handleResolve, reject: handleReject } = useServerRequestActions();

  if (conversation.isLoading || conversation.isPending) {
    return <ConversationWorkspaceState state="loading" />;
  }
  if (conversation.isError || !conversation.data) {
    return (
      <ConversationWorkspaceState
        state="error"
        retrying={conversation.isFetching}
        onRetry={() => void conversation.resync().catch(() => undefined)}
      />
    );
  }

  const turnError = liveThread?.completedTurn?.error ?? (latestTurn?.status === "failed" ? latestTurn.error : null);
  const editError = revertThread.error ?? sendMessage.error;
  const canEdit =
    liveThread?.status !== "running" &&
    liveThread?.status !== "resynchronizing" &&
    !revertThread.isPending &&
    !sendMessage.isPending;
  const hasMinimap = items.some((item) => item.type === "userMessage");
  const gitDiff = gitDiffQuery.data ?? null;
  return (
    <ConversationWorkspaceView
      hasMinimap={hasMinimap}
      minimap={<ConversationMinimap items={items} timelineRef={timelineRef} />}
      alerts={
        <>
          {turnError && (
            <p className="alert alert-error" role="alert">
              <span>{t("turnError", { error: turnError.message })}</span>
              {turnError.additionalDetails && <span>{turnError.additionalDetails}</span>}
            </p>
          )}
          {editError && (
            <p className="alert alert-error" role="alert">
              {t("editError", { error: editError.message })}
            </p>
          )}
        </>
      }
      timeline={
        <ChatActivityTimeline
          key={threadId}
          connected={events.connected ?? true}
          items={items}
          liveStatus={liveStatus}
          onEdit={canEdit ? handleEdit : undefined}
          onOpenTurnDiffFile={handleOpenTurnDiffFile}
          onReject={handleReject}
          onResolve={handleResolve}
          pendingRequests={pendingRequests}
          onAtBottomChange={setIsAtBottom}
          requestSourceLabels={subagentRequestSourceLabels}
          timelineRef={timelineRef}
          turns={turns}
          turnDiffs={turnDiffs}
          workingTurnId={workingTurnId}
          workingStartedAt={workingStartedAt}
          completedTurn={completedTurn}
        />
      }
      goal={<CurrentGoal threadId={threadId} />}
      queue={<QueuedMessages threadId={threadId} />}
      composer={
        <Composer
          threadId={threadId}
          cwd={workspacePath}
          actions={composerActions}
          appServerConnected={events.connected ?? false}
          activeTurnId={liveThread?.activeTurnId ?? null}
          model={conversation.data.thread.model}
          reasoningEffort={conversation.data.thread.reasoningEffort}
          pendingUserInputRequests={pendingUserInputRequests}
          onResolveUserInput={handleResolve}
        />
      }
      summary={
        <ThreadSummaryPanel
          threadId={threadId}
          workspacePath={workspacePath}
          branch={integrations.branch}
          githubLinks={integrations.githubLinks}
          onOpenGitHubLink={integrations.openGitHubLink}
          gitDiff={gitDiff}
          onReviewGitDiff={() => {
            if (workspacePath) {
              onOpenThreadDiff?.({ threadId, workspace: workspacePath });
            }
          }}
          onOpenTerminal={() =>
            onOpenThreadTerminal?.({
              threadId,
              cwd: workspacePath ?? null,
            })
          }
          onOpenExplorer={() => {
            if (workspacePath) onOpenThreadExplorer?.({ threadId, workspace: workspacePath });
          }}
          onOpenSubagent={onOpenSubagent}
          onOpenWorkspace={integrations.openFolder}
          onOpenEditor={integrations.openEditor}
          tokenUsage={tokenUsage}
          subagents={subagents}
        />
      }
      isAtBottom={isAtBottom}
      onScrollToBottom={scrollToBottom}
    />
  );
}
