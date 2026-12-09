import { useThreadQueue } from "@/app-server/hooks";
import { QueuedMessagesView } from "./QueuedMessagesView";

export function QueuedMessages({ threadId }: { threadId: string }) {
  const queue = useThreadQueue(threadId);
  return <QueuedMessagesView submissions={queue.data?.data ?? []} />;
}
