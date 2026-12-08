import type { Story } from "@ruxex/component-catalog";

import { SubagentDetail } from "./SubagentDetail";

export default { title: "Composite / Thread Summary / Subagent Detail" };

export const Loading: Story = () => <SubagentDetail onBack={() => undefined} threadId="child-catalog" />;
