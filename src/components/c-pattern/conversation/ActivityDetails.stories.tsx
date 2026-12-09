import type { Story } from "@ruxex/component-catalog";

import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import type { ConversationViewItem } from "./conversation-model";
import { ActivityDetails } from "./ActivityDetails";

export default { title: "C Pattern / Conversation / Activity Details" };

const item: ConversationViewItem = {
  id: "activity-details",
  turnId: "turn-catalog",
  type: "commandExecution",
  category: "activity",
  title: "Run checks",
  text: "All checks passed.",
  metadata: {
    command: "pnpm check:catalog",
    cwd: "/workspace/ruxex",
    status: "completed",
    exitCode: "0",
  },
};

export const CommandAndMetadata: Story = () => (
  <CatalogSurface>
    <ActivityDetails item={item} />
  </CatalogSurface>
);
