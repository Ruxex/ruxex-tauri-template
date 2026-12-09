import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { ActivityItem } from "@/components/c-pattern/conversation/ActivityItem";
import { ImageGallery } from "@/components/c-pattern/conversation/ImageView";
import { ConversationItem } from "@/components/c-pattern/conversation/ConversationItem";
import type { ConversationViewItem } from "@/components/c-pattern/conversation/conversation-model";
import { TurnDiffPanel } from "@/components/c-pattern/conversation/TurnDiffPanel";
import type { v2 } from "@/protocol";
import {
  findLastIndex,
  formatDuration,
  getTurnDurationSeconds,
  groupImageRuns,
  previewImages,
} from "./chat-activity-timeline-model";

export function TimelineItem({
  item,
  onEdit,
  isStreaming = false,
}: {
  item: ConversationViewItem;
  onEdit?: (item: ConversationViewItem, editedText: string) => void | Promise<void>;
  isStreaming?: boolean;
}) {
  return item.category === "message" ? (
    <ConversationItem isStreaming={isStreaming} item={item} onEdit={onEdit} />
  ) : (
    <ActivityItem item={item} />
  );
}

export function CompletedTurnGroup({
  items,
  onEdit,
  onOpenTurnDiffFile,
  turn,
  turnDiff,
}: {
  items: ConversationViewItem[];
  onEdit?: (item: ConversationViewItem, editedText: string) => void | Promise<void>;
  onOpenTurnDiffFile?: (path: string) => void;
  turn: v2.Turn;
  turnDiff?: string;
}) {
  const { t } = useTranslation("chats");

  const finalAssistantIndex = findLastIndex(
    items,
    (item) => item.type === "agentMessage" && item.text.trim().length > 0,
  );
  const userItems = items.filter((item) => item.type === "userMessage");
  const collapsedItems = items.filter(
    (item, index) =>
      item.type !== "userMessage" && index !== finalAssistantIndex && (item.type !== "imageView" || !item.imagePath),
  );
  const imageGroups = groupImageRuns(items);
  const finalAssistant = finalAssistantIndex === -1 ? null : items[finalAssistantIndex];
  const workedSeconds = getTurnDurationSeconds(turn);
  const workedLabel =
    workedSeconds === null ? t("worked") : t("workedFor", { duration: formatDuration(workedSeconds) });

  return (
    <Fragment>
      {userItems.map((item) => (
        <Fragment key={`item:${item.turnId}:${item.id}`}>
          <TimelineItem item={item} onEdit={onEdit} />
        </Fragment>
      ))}
      {collapsedItems.length > 0 && (
        <details className="border-t border-base-300 pt-3 text-sm text-base-content/60">
          <summary className="cursor-pointer select-none text-left">{workedLabel}</summary>
          <div className="mt-3 space-y-0">
            {collapsedItems.map((item) => (
              <Fragment key={`item:${item.turnId}:${item.id}`}>
                <TimelineItem item={item} onEdit={onEdit} />
              </Fragment>
            ))}
          </div>
        </details>
      )}
      {imageGroups.map((group) => (
        <ImageGallery key={group[0].id} images={group.flatMap(previewImages)} />
      ))}
      {finalAssistant && (
        <Fragment key={`item:${finalAssistant.turnId}:${finalAssistant.id}`}>
          <TimelineItem item={finalAssistant} onEdit={onEdit} />
        </Fragment>
      )}
      {turnDiff && <TurnDiffPanel diff={turnDiff} onSelectFile={onOpenTurnDiffFile} />}
    </Fragment>
  );
}

export function WorkingIndicator({
  active = false,
  bubble = false,
  empty = false,
  label,
}: {
  active?: boolean;
  bubble?: boolean;
  empty?: boolean;
  label: string;
}) {
  return (
    <div
      aria-hidden={bubble || undefined}
      aria-label={label}
      aria-live={bubble ? "off" : "polite"}
      className={
        empty
          ? "mx-auto flex max-w-md items-center justify-center gap-3 rounded-box border border-dashed border-primary/30 bg-base-100 px-5 py-6 text-center text-sm text-base-content/70 shadow-sm"
          : bubble
            ? "mt-3 flex w-fit items-center gap-2 rounded-box bg-base-200 px-3 py-2 text-xs text-base-content/60"
            : "border-t border-base-300 pt-3 text-left text-sm text-base-content/60"
      }
      role="status"
    >
      {active ? (
        <>
          <span aria-hidden="true" className="working-indicator-dots" data-testid="working-indicator-dots">
            <span />
            <span />
            <span />
          </span>
          {!bubble && (
            <span className="ml-2" data-testid="working-indicator-label">
              {label}
            </span>
          )}
        </>
      ) : (
        <span data-testid="working-indicator-label">{label}</span>
      )}
    </div>
  );
}
