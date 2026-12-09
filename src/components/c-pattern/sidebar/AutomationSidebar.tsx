import { useSchedules } from "@/app-server/hooks";
import { AutomationSidebarView } from "./AutomationSidebarView";

export function AutomationSidebar({ onClose }: { onClose: () => void }) {
  const { query } = useSchedules();
  return (
    <AutomationSidebarView
      onClose={onClose}
      schedules={query.data ?? []}
      isLoading={query.isLoading}
      isError={query.isError}
      error={query.error}
    />
  );
}
