import type { RefObject } from "react";
import { Fragment, memo } from "react";
import { useTranslation } from "react-i18next";
import type { PendingServerRequest, ThreadExecutionState } from "@/app-server/event-reducer";
import { ServerRequestCard } from "@/components/c-pattern/approvals/ServerRequestCard";
import {
  areConversationViewItemsEqual,
  type ConversationViewItem,
} from "@/components/c-pattern/conversation/conversation-model";
import { ImageGallery } from "@/components/c-pattern/conversation/ImageView";
import { TurnDiffPanel } from "@/components/c-pattern/conversation/TurnDiffPanel";
import type { v2 } from "@/protocol";
import {
  findWorkingIndicatorInsertionIndex,
  formatDuration,
  getTurnDurationSeconds,
  groupConversationItems,
  isVisibleTimelineItem,
  previewImages,
} from "./chat-activity-timeline-model";
import { CompletedTurnGroup, TimelineItem, WorkingIndicator } from "./TimelineActivityParts";
import { useTimelineAutoScroll } from "./useTimelineAutoScroll";
import { useWorkingSeconds } from "./useWorkingSeconds";

type ChatActivityTimelineProps = {
  connected: boolean;
  items: ConversationViewItem[];
  liveStatus?: ThreadExecutionState["status"];
  onEdit?: (item: ConversationViewItem, editedText: string) => void | Promise<void>;
  onOpenTurnDiffFile?: (path: string) => void;
  onReject: (requestId: PendingServerRequest["requestId"], message: string) => Promise<void>;
  onResolve: (requestId: PendingServerRequest["requestId"], result: unknown) => Promise<void>;
  pendingRequests: PendingServerRequest[];
  onAtBottomChange?: (atBottom: boolean) => void;
  requestSourceLabels?: ReadonlyMap<string, string>;
  timelineRef?: RefObject<HTMLElement | null>;
  turns?: v2.Turn[];
  turnDiffs?: Readonly<Record<string, string>>;
  workingTurnId?: string | null;
  workingStartedAt?: number | null;
  completedTurn?: v2.Turn | null;
};

export const ChatActivityTimeline = memo(function ChatActivityTimeline({
  connected,
  items,
  liveStatus,
  onEdit,
  onOpenTurnDiffFile,
  onReject,
  onResolve,
  pendingRequests,
  onAtBottomChange,
  requestSourceLabels,
  timelineRef: suppliedTimelineRef,
  turns = [],
  turnDiffs,
  workingTurnId,
  workingStartedAt,
  completedTurn,
}: ChatActivityTimelineProps) {
  const { t } = useTranslation("chats");

  const visibleItems = items.filter(isVisibleTimelineItem);
  const timelineRef = useTimelineAutoScroll({
    items: visibleItems,
    pendingRequests,
    liveStatus,
    timelineRef: suppliedTimelineRef,
    onAtBottomChange,
  });
  const turnGroups = groupConversationItems(visibleItems);
  const completedTurns = new Map(turns.filter((turn) => turn.status === "completed").map((turn) => [turn.id, turn]));
  if (completedTurn?.status === "completed") {
    completedTurns.set(completedTurn.id, completedTurn);
  }
  const isBusy = liveStatus === "running" || liveStatus === "resynchronizing";
  const showActiveIndicator = isBusy && pendingRequests.length === 0;
  const showCompletedIndicator = !isBusy && completedTurn != null;
  const showTerminalIndicator = showCompletedIndicator && completedTurn?.status !== "completed";
  const workingSeconds = useWorkingSeconds(showActiveIndicator ? workingStartedAt : null);
  const workingLabel = workingSeconds === null ? t("working") : t("workingFor", { count: workingSeconds });
  const workedSeconds = completedTurn ? getTurnDurationSeconds(completedTurn) : null;
  const workedLabel =
    workedSeconds === null ? t("worked") : t("workedFor", { duration: formatDuration(workedSeconds) });
  const indicatorLabel = showActiveIndicator ? workingLabel : workedLabel;
  const indicatorTurnId = showActiveIndicator ? workingTurnId : (completedTurn?.id ?? null);
  const showIndicator = showActiveIndicator || showTerminalIndicator;

  return (
    <section aria-busy={isBusy} aria-label={t("chatActivity")} className="space-y-0 p-4" ref={timelineRef}>
      {visibleItems.length === 0 && (showIndicator || showCompletedIndicator) && (
        <WorkingIndicator active={showActiveIndicator} empty label={indicatorLabel} />
      )}
      {turnGroups.map((group) => {
        const completedTurnForGroup = completedTurns.get(group.turnId);
        if (completedTurnForGroup) {
          return (
            <CompletedTurnGroup
              key={`turn:${group.turnId}`}
              onOpenTurnDiffFile={onOpenTurnDiffFile}
              onEdit={onEdit}
              turnDiff={turnDiffs?.[group.turnId]}
              turn={completedTurnForGroup}
              items={group.items}
            />
          );
        }

        const showActiveHere = showActiveIndicator && group.turnId === (workingTurnId ?? turnGroups[0]?.turnId);
        const showTerminalHere = showTerminalIndicator && group.turnId === indicatorTurnId;
        const insertionIndex = showActiveHere ? findWorkingIndicatorInsertionIndex(group.items) : 0;

        return (
          <Fragment key={`turn:${group.turnId}`}>
            {showTerminalHere && <WorkingIndicator active={false} label={indicatorLabel} />}
            {showActiveHere && insertionIndex === 0 && <WorkingIndicator active label={workingLabel} />}
            {group.items.map((item, index) => {
              const previews = previewImages(item);
              const previousHasPreviews = index > 0 && previewImages(group.items[index - 1]).length > 0;
              return (
                <Fragment key={`item:${item.turnId}:${item.id}`}>
                  {(item.type !== "imageView" || previews.length === 0) && (
                    <TimelineItem
                      item={item}
                      isStreaming={showActiveHere && item.type === "agentMessage"}
                      onEdit={onEdit}
                    />
                  )}
                  {previews.length > 0 && !previousHasPreviews && (
                    <ImageGallery images={getConsecutiveImages(group.items, index)} />
                  )}
                  {showActiveHere && index + 1 === insertionIndex && <WorkingIndicator active label={workingLabel} />}
                </Fragment>
              );
            })}
            {group.turnId !== workingTurnId && turnDiffs?.[group.turnId] && (
              <TurnDiffPanel diff={turnDiffs[group.turnId]} onSelectFile={onOpenTurnDiffFile} />
            )}
          </Fragment>
        );
      })}
      {pendingRequests.map((pending) => (
        <ServerRequestCard
          connected={connected}
          key={`request:${String(pending.requestId)}`}
          onReject={(message) => onReject(pending.requestId, message)}
          onResolve={(result) => onResolve(pending.requestId, result)}
          pending={pending}
          sourceLabel={pending.threadId ? requestSourceLabels?.get(pending.threadId) : undefined}
        />
      ))}
      {showActiveIndicator && <WorkingIndicator active bubble label={workingLabel} />}
      <div aria-hidden="true" className="h-8" data-reply-space="true" />
      {visibleItems.length === 0 &&
        pendingRequests.length === 0 &&
        !isBusy &&
        !showCompletedIndicator &&
        !showIndicator && <p className="py-12 text-center text-base-content/60">{t("noActivityYet")}</p>}
    </section>
  );
}, areChatActivityTimelinePropsEqual);

function areChatActivityTimelinePropsEqual(
  left: ChatActivityTimelineProps,
  right: ChatActivityTimelineProps,
): boolean {
  return (
    left.connected === right.connected &&
    left.liveStatus === right.liveStatus &&
    left.onEdit === right.onEdit &&
    left.onOpenTurnDiffFile === right.onOpenTurnDiffFile &&
    left.onReject === right.onReject &&
    left.onResolve === right.onResolve &&
    left.onAtBottomChange === right.onAtBottomChange &&
    left.requestSourceLabels === right.requestSourceLabels &&
    left.timelineRef === right.timelineRef &&
    left.workingTurnId === right.workingTurnId &&
    left.workingStartedAt === right.workingStartedAt &&
    left.completedTurn === right.completedTurn &&
    left.turns === right.turns &&
    left.turnDiffs === right.turnDiffs &&
    areConversationItemsEqual(left.items, right.items) &&
    arePendingRequestsEqual(left.pendingRequests, right.pendingRequests)
  );
}

function areConversationItemsEqual(left: ConversationViewItem[], right: ConversationViewItem[]): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((item, index) => {
        const other = right[index];
        return other !== undefined && areConversationViewItemsEqual(item, other);
      }))
  );
}

function arePendingRequestsEqual(left: PendingServerRequest[], right: PendingServerRequest[]): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((request, index) => {
        const other = right[index];
        return (
          other !== undefined &&
          request.requestId === other.requestId &&
          request.threadId === other.threadId &&
          request.turnId === other.turnId &&
          request.itemId === other.itemId &&
          request.request === other.request
        );
      }))
  );
}

function getConsecutiveImages(items: ConversationViewItem[], start: number) {
  const images: ReturnType<typeof previewImages> = [];
  for (const item of items.slice(start)) {
    const previews = previewImages(item);
    if (previews.length === 0) break;
    images.push(...previews);
  }
  return images;
}
