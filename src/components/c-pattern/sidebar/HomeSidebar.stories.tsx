import type { Story } from "@ruxex/component-catalog";

import { HomeSidebar } from "./HomeSidebar";

export default { title: "C Pattern / Sidebar / Home Sidebar" };

export const Empty: Story = () => (
  <div className="h-[40rem]">
    <HomeSidebar onClose={() => undefined} />
  </div>
);
