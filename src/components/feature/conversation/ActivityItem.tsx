import { useTranslation } from "react-i18next";
import { memo } from "react";

import { areConversationViewItemsEqual, type ConversationViewItem } from "./conversation-model";
import { ActivityDetails } from "./ActivityDetails";
import { ActivitySummary } from "./ActivitySummary";
import { getActivityPresentation } from "./activity-presentation";
import type { ArtifactPreviewData } from "@/platform/native";
import type { ArtifactActions } from "@/app/useArtifactPreview";

type ActivityItemProps = {
  item: ConversationViewItem;
  loadArtifactPreview?: (path: string) => Promise<ArtifactPreviewData>;
  artifactActions?: ArtifactActions;
};

export const ActivityItem = memo(
  function ActivityItem({ item, loadArtifactPreview, artifactActions }: ActivityItemProps) {
    const { t } = useTranslation("conversation");
    const presentation = getActivityPresentation(item.type, t);
    const isCommandExecution = item.type === "commandExecution";

    return (
      <details className={`collapse collapse-arrow bg-base-100 ${isCommandExecution ? "" : "border border-base-300"}`}>
        <ActivitySummary item={item} presentation={presentation} />
        <div className={`collapse-content ${isCommandExecution ? "pt-2 pb-0" : ""}`}>
          <ActivityDetails item={item} loadArtifactPreview={loadArtifactPreview} artifactActions={artifactActions} />
        </div>
      </details>
    );
  },
  (left, right) =>
    areConversationViewItemsEqual(left.item, right.item) &&
    left.loadArtifactPreview === right.loadArtifactPreview &&
    left.artifactActions === right.artifactActions,
);
