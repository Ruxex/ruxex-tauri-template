import type { Story } from "@ruxex/component-catalog";
import { EditorCommandCard } from "./EditorCommandCard";

export default { title: "Feature / Settings / Editor Command Card" };

export const Configured: Story = () => (
  <div className="max-w-3xl p-4">
    <EditorCommandCard command="code --reuse-window {file}:{line}" onCommandChange={() => undefined} />
  </div>
);
