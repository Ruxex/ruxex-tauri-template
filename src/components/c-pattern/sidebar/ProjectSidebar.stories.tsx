import type { Story } from "@ruxex/component-catalog";

import { ProjectSidebar } from "./ProjectSidebar";

export default { title: "C Pattern / Sidebar / Project Sidebar" };

export const Expanded: Story = () => (
  <div className="h-[40rem]">
    <ProjectSidebar activePanel="home" collapsed={false} onPanelChange={() => undefined} onToggle={() => undefined} />
  </div>
);

export const Collapsed: Story = () => (
  <div className="h-[40rem]">
    <ProjectSidebar activePanel="home" collapsed onPanelChange={() => undefined} onToggle={() => undefined} />
  </div>
);
