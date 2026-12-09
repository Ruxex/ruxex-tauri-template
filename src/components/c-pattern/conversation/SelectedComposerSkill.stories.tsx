import type { Story } from "@ruxex/component-catalog";
import { SelectedComposerSkill } from "./SelectedComposerSkill";

export default { title: "C Pattern / Conversation / Selected Composer Skill" };

export const Selected: Story = () => (
  <div className="p-4">
    <SelectedComposerSkill skill={{ name: "review", path: "/skills/review" }} onRemove={() => undefined} />
  </div>
);
