import type { Story } from "@ruxex/component-catalog";

import { SIDEBAR_PANELS } from "./navigation";
import { RouteSidebar, SidebarContextPanel } from "./RouteSidebar";

export default { title: "C Pattern / Sidebar / Route Sidebar" };

const panel = SIDEBAR_PANELS.find((item) => item.id === "automation") ?? SIDEBAR_PANELS[0];

export const Route: Story = () => (
  <div className="h-[32rem]">
    <RouteSidebar onClose={() => undefined} panel={panel} />
  </div>
);

export const ContextPanel: Story = () => (
  <div className="h-[32rem]">
    <SidebarContextPanel activePanel="settings" onClose={() => undefined} />
  </div>
);
