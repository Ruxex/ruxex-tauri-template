import type { Story } from "@ruxex/component-catalog";

import { SettingsSidebar } from "./SettingsSidebar";

export default { title: "Feature / Sidebar / Settings Sidebar" };

export const Default: Story = () => (
  <div className="h-[40rem]">
    <SettingsSidebar onClose={() => undefined} />
  </div>
);
