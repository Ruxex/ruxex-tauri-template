import type { Story } from "@ruxex/component-catalog";

import { MessageContent } from "./MessageContent";

export default { title: "C Pattern / Conversation / Message Content" };

export const Markdown: Story = () => <MessageContent text="## A message\n\nMarkdown content remains supported." />;
