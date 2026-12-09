import type { Story } from "@ruxex/component-catalog";
import { ComposerOptions } from "./ComposerOptions";

export default { title: "B Control / Conversation / Composer Options" };

export const Default: Story = () => (
  <div className="bg-base-200 p-4">
    <ComposerOptions
      disabled={false}
      goalMode={false}
      onAttach={() => undefined}
      onGoalModeChange={() => undefined}
      onPlanModeChange={() => undefined}
      planMode={false}
    />
  </div>
);

export const Disabled: Story = () => (
  <div className="bg-base-200 p-4">
    <ComposerOptions
      disabled
      goalMode={false}
      onAttach={() => undefined}
      onGoalModeChange={() => undefined}
      onPlanModeChange={() => undefined}
      planMode={false}
    />
  </div>
);
