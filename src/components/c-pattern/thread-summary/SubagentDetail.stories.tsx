import type { Story } from "@ruxex/component-catalog";
import { SubagentDetailView } from "./SubagentDetailView";

export default { title: "C Pattern / Thread Summary / Subagent Detail" };
const onBack = () => undefined;

export const Loading: Story = () => <SubagentDetailView state="loading" onBack={onBack} />;
export const ErrorState: Story = () => <SubagentDetailView state="error" onBack={onBack} />;
export const Conversation: Story = () => (
  <SubagentDetailView
    state="ready"
    onBack={onBack}
    name="Review helper"
    items={[
      {
        id: "subagent-message",
        turnId: "turn-catalog",
        type: "agentMessage",
        category: "message",
        title: "Review helper",
        text: "The component tests are passing.",
      },
    ]}
  />
);
