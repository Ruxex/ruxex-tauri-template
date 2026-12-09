import { useAllProjectList } from "@/app-server/hooks";
import { ThreadList } from "@/components/c-pattern/sidebar/ThreadList";
import { ChatSearchBox } from "./ChatSearchBox";
import { ChatSidebarSectionsView } from "./ChatSidebarSectionsView";

export function ChatSidebarSections({
  onClose,
  selectedThreadId,
}: {
  onClose: () => void;
  selectedThreadId?: string;
}) {
  const projects = useAllProjectList({ limit: 100, sortKey: "position", sortDirection: "asc" });
  return (
    <ChatSidebarSectionsView
      projects={projects}
      onRetry={() => void projects.refetch()}
      search={<ChatSearchBox onSelect={() => onClose()} />}
      renderThreadList={(projectId) => <ThreadList projectId={projectId} selectedThreadId={selectedThreadId} />}
    />
  );
}
