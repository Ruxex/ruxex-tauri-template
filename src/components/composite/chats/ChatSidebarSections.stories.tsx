import type { Story } from "@ruxex/component-catalog";

import { ChatSidebarSections } from "./ChatSidebarSections";

export default { title: "Composite / Chats / Chat Sidebar Sections" };

export const EmptyProjects: Story = () => (
  <div className="h-[32rem] w-80 bg-base-100 p-4">
    <ChatSidebarSections onClose={() => undefined} />
  </div>
);
