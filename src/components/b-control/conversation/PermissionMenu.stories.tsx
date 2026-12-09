import type { Story } from "@ruxex/component-catalog";
import { PermissionMenu } from "./PermissionMenu";

export default { title: "B Control / Conversation / Permission Menu" };

export const ApprovalRequired: Story = () => (
  <div className="bg-base-200 p-4">
    <PermissionMenu disabled={false} mode="ask" onModeChange={() => undefined} />
  </div>
);

export const FullAccess: Story = () => (
  <div className="bg-base-200 p-4">
    <PermissionMenu disabled={false} mode="full-access" onModeChange={() => undefined} />
  </div>
);

export const Locked: Story = () => (
  <div className="bg-base-200 p-4">
    <PermissionMenu disabled={false} locked mode="full-access" onModeChange={() => undefined} />
  </div>
);
