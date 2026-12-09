import type { Story } from "@ruxex/component-catalog";

import { noopAsync } from "../../../../.catalog/support/catalog-data";
import { ChatActivityTimeline } from "./ChatActivityTimeline";

export default { title: "C Pattern / Chats / Chat Activity Timeline" };

export const Empty: Story = () => (
  <ChatActivityTimeline connected items={[]} onReject={noopAsync} onResolve={noopAsync} pendingRequests={[]} />
);

export const Working: Story = () => (
  <ChatActivityTimeline
    connected
    items={[]}
    liveStatus="running"
    onReject={noopAsync}
    onResolve={noopAsync}
    pendingRequests={[]}
    workingStartedAt={Math.floor(Date.now() / 1_000) - 12}
    workingTurnId="turn-catalog"
  />
);
