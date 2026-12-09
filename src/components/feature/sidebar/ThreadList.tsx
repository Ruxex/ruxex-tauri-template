import { useThreadReadState } from "@/app/thread-read-state";
import { activeThreadListParams, useArchiveThread, useThreadActivity, useThreadList } from "@/app-server/hooks";
import { projectThreadListParams } from "@/app-server/hooks/useProjects";
import type { v2 } from "@/protocol";
import { chatStatusFromThreadStatus } from "@/components/composite/chats/chat-status";
import { ThreadListRowView, ThreadListView } from "./ThreadListView";

type ThreadListProps = {
  projectId?: string;
  selectedThreadId?: string;
  onSelect?: () => void;
};

type ThreadListThread = {
  id: string;
  name?: string | null;
  preview?: string | null;
  model?: string | null;
  updatedAt: number;
  status?: v2.ThreadStatus;
};

export function ThreadList({ projectId, selectedThreadId, onSelect }: ThreadListProps) {
  const threads = useThreadList(projectId ? projectThreadListParams(projectId) : activeThreadListParams());
  const archiveThread = useArchiveThread();
  return (
    <ThreadListView
      isLoading={threads.isLoading}
      isError={threads.isError}
      isFetching={threads.isFetching}
      isEmpty={!threads.data?.data.length}
      onRetry={() => void threads.refetch()}
    >
      {threads.data?.data.map((thread) => (
        <ThreadListRow
          key={thread.id}
          onClick={onSelect}
          onArchive={() => void archiveThread.mutateAsync({ threadId: thread.id })}
          isArchiving={archiveThread.isPending}
          selected={selectedThreadId === thread.id}
          thread={thread}
        />
      ))}
    </ThreadListView>
  );
}

function ThreadListRow({
  thread,
  selected,
  onClick,
  onArchive,
  isArchiving,
}: {
  thread: ThreadListThread;
  selected: boolean;
  onClick?: () => void;
  onArchive: () => void;
  isArchiving: boolean;
}) {
  const activity = useThreadActivity(thread.id);
  const { isThreadUnread } = useThreadReadState();

  return (
    <ThreadListRowView
      selected={selected}
      status={chatStatusFromThreadStatus(thread.status, activity.status, activity.waitingForRequest)}
      thread={thread}
      unread={isThreadUnread(thread.id, thread.updatedAt)}
      onClick={onClick}
      onArchive={onArchive}
      isArchiving={isArchiving}
    />
  );
}
