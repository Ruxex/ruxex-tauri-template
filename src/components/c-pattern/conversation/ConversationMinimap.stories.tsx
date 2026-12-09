import type { Story } from "@ruxex/component-catalog";
import { useRef } from "react";

import type { ConversationViewItem } from "./conversation-model";
import { ConversationMinimap } from "./ConversationMinimap";

export default { title: "C Pattern / Conversation / Conversation Minimap" };

const manyItems: ConversationViewItem[] = Array.from({ length: 120 }, (_, index) => ({
  id: `user-many-${index + 1}`,
  turnId: "turn-catalog-many",
  type: "userMessage",
  category: "message",
  title: "You",
  text: `Example message ${index + 1} in the long conversation.`,
}));
export const ManyMarkers: Story = () => {
  const timelineRef = useRef<HTMLElement>(null);
  return (
    <div className="h-[calc(100dvh_-_3.5rem)] w-full overflow-x-hidden">
      <div className="@container/chat grid h-full w-[64rem] grid-cols-[3rem_minmax(0,1fr)]">
        <ConversationMinimap items={manyItems} timelineRef={timelineRef} />
        <div aria-hidden="true" />
      </div>
    </div>
  );
};
