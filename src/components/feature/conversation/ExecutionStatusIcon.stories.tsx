import type { Story } from "@ruxex/component-catalog";
import { ExecutionStatusIcon } from "./ExecutionStatusIcon";

export default { title: "Feature / Conversation / Execution Status Icon" };

export const InProgress: Story = () => <ExecutionStatusIcon status="inProgress" />;
export const Completed: Story = () => <ExecutionStatusIcon status="completed" />;
export const Failed: Story = () => <ExecutionStatusIcon status="failed" />;
