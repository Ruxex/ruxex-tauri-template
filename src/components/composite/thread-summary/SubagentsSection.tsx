import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAppServerEvents, useServerRequests, useSubagentThreadList } from "@/app-server/hooks";
import { buildSubagentRows } from "./subagent-model";
import { SubagentsSectionView } from "./SubagentsSectionView";

type SubagentsSectionProps = {
  parentThreadId: string;
  selectedThreadId: string | null;
  onSelect: (threadId: string) => void;
};

export function SubagentsSection({ parentThreadId, selectedThreadId, onSelect }: SubagentsSectionProps) {
  const { t } = useTranslation("conversation");
  const childThreads = useSubagentThreadList(parentThreadId);
  const events = useAppServerEvents();
  const pendingRequests = useServerRequests();
  const rows = useMemo(
    () => buildSubagentRows(childThreads.data?.data ?? [], events.threads, pendingRequests, t),
    [childThreads.data?.data, events.threads, pendingRequests, t],
  );
  return (
    <SubagentsSectionView
      rows={rows}
      isLoading={childThreads.isLoading}
      isError={childThreads.isError}
      selectedThreadId={selectedThreadId}
      onSelect={onSelect}
    />
  );
}
