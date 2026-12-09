import type { Story } from "@ruxex/component-catalog";

import { PluginsSidebar } from "./PluginsSidebar";

export default { title: "C Pattern / Sidebar / Plugins Sidebar" };

export const Empty: Story = () => (
  <div className="h-[40rem]">
    <PluginsSidebar onClose={() => undefined} />
  </div>
);
