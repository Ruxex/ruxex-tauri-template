import type { Story } from "@ruxex/component-catalog";
import { ExecutionStatusSummary, ExitCodeDisplay } from "./ExecutionStatusSummary";

export default { title: "A Element / Conversation / Execution Status Summary" };

export const Completed: Story = () => <ExecutionStatusSummary status="completed" exitCode="0" subject="Command" />;
export const Failed: Story = () => <ExecutionStatusSummary status="failed" exitCode="1" subject="Command" />;
export const NonZeroExitCode: Story = () => <ExitCodeDisplay exitCode="1" />;
