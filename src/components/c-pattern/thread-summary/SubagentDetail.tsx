import { useThreadConversation } from "@/app-server/hooks";
import { normalizeThreadItem } from "@/components/c-pattern/conversation/conversation-model";
import { SubagentDetailView } from "./SubagentDetailView";

export function SubagentDetail({ threadId, onBack }: { threadId: string; onBack: () => void }) {
  const conversation = useThreadConversation(threadId);
  if (conversation.isLoading || conversation.isPending) return <SubagentDetailView state="loading" onBack={onBack} />;
  if (conversation.isError || !conversation.data) return <SubagentDetailView state="error" onBack={onBack} />;
  return (
    <SubagentDetailView
      state="ready"
      onBack={onBack}
      name={conversation.data.thread.name ?? conversation.data.thread.agentNickname}
      items={conversation.data.items.data.map(({ turnId, item }) => normalizeThreadItem(turnId, item))}
    />
  );
}
