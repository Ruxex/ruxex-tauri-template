import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { SubagentConversationPaneView } from "./SubagentConversationPaneView";

export default { title: "C Pattern / Thread Summary / Subagent Conversation Pane" };

export const Loading: Story = () => (
  <div className="h-96 border border-base-300 bg-base-100">
    <SubagentConversationPaneView state="loading" />
  </div>
);

export const Failed: Story = () => {
  const [retrying, setRetrying] = useState(false);
  return (
    <div className="h-96 border border-base-300 bg-base-100">
      <SubagentConversationPaneView state="error" retrying={retrying} onRetry={() => setRetrying(true)} />
    </div>
  );
};

export const Conversation: Story = () => (
  <div className="h-96 border border-base-300 bg-base-100">
    <SubagentConversationPaneView
      state="ready"
      timeline={{
        connected: true,
        items: [
          {
            id: "subagent-message",
            turnId: "turn-catalog",
            type: "agentMessage",
            category: "message",
            title: "Assistant",
            text: "I reviewed the component states and found no regressions.",
          },
        ],
        pendingRequests: [],
        onResolve: async () => {},
        onReject: async () => {},
      }}
    />
  </div>
);
