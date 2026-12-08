import type { Story } from "@ruxex/component-catalog";

import { SidebarHeader } from "./SidebarHeader";

export default { title: "Feature / Sidebar / Sidebar Header" };

export const Default: Story = () => <SidebarHeader label="Settings" onClose={() => undefined} />;
