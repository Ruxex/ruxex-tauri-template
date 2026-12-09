import { useDeleteThreadQueueItem, useThreadQueue, useUpdateThreadQueue } from "@/app-server/hooks";
import { QueuedMessagesView } from "./QueuedMessagesView";

export function QueuedMessages({ threadId }: { threadId: string }) {
  const queue = useThreadQueue(threadId);
  const updateQueueItem = useUpdateThreadQueue();
  const deleteQueueItem = useDeleteThreadQueueItem();

  return (
    <QueuedMessagesView
      error={updateQueueItem.error || deleteQueueItem.error}
      onDelete={(submission) => deleteQueueItem.mutateAsync({ threadId, queuedSubmissionId: submission.id })}
      onUpdate={(submission, input) =>
        updateQueueItem.mutateAsync({ threadId, queuedSubmissionId: submission.id, input })
      }
      pending={updateQueueItem.isPending || deleteQueueItem.isPending}
      submissions={queue.data?.data ?? []}
    />
  );
}
