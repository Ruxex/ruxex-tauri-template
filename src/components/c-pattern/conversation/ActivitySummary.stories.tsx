import type { Story } from "@ruxex/component-catalog";
import { getActivityPresentation } from "./activity-presentation";
import type { ConversationViewItem } from "./conversation-model";
import { ActivitySummary } from "./ActivitySummary";

export default { title: "C Pattern / Conversation / Activity Summary" };

const item: ConversationViewItem = {
  id: "activity-summary",
  turnId: "turn-catalog",
  type: "commandExecution",
  category: "activity",
  title: "Run typecheck",
  text: "",
  metadata: { command: "pnpm typecheck", status: "inProgress" },
};

export const RunningCommand: Story = () => (
  <details className="collapse collapse-arrow mx-auto max-w-3xl border border-base-300 bg-base-100" open>
    <ActivitySummary item={item} presentation={getActivityPresentation(item.type)} />
  </details>
);
