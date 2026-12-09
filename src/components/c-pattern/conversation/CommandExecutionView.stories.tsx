import type { Story } from "@ruxex/component-catalog";
import { CommandExecutionView } from "./CommandExecutionView";

export default { title: "C Pattern / Conversation / Command Execution View" };

export const Completed: Story = () => (
  <CommandExecutionView command="pnpm check" result={"All checks passed.\nNo changes required."} />
);
export const Running: Story = () => (
  <CommandExecutionView command="pnpm test --watch" result={"Running test suite…\nWaiting for file changes."} />
);
export const EmptyOutput: Story = () => <CommandExecutionView command="git status --short" result="" />;
export const Failed: Story = () => (
  <CommandExecutionView command="pnpm test --runInBand" result="Test suite failed with one assertion." />
);
