import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { CurrentGoalView } from "./CurrentGoalView";

export default { title: "C Pattern / Conversation / Current Goal" };

function GoalExample({ initialStatus }: { initialStatus: "active" | "paused" }) {
  const [goal, setGoal] = useState<{ status: "active" | "paused"; objective: string } | null>({
    status: initialStatus,
    objective: "Complete the catalog coverage.",
  });
  return (
    <CatalogSurface>
      <CurrentGoalView
        goal={goal}
        pending={false}
        error={null}
        onToggle={(status) => setGoal((current) => current && { ...current, status })}
        onSave={(objective, onSuccess) => {
          setGoal((current) => current && { ...current, objective });
          onSuccess();
        }}
        onDelete={() => setGoal(null)}
        onEdit={() => {}}
      />
    </CatalogSurface>
  );
}

export const Active: Story = () => <GoalExample initialStatus="active" />;
export const Paused: Story = () => <GoalExample initialStatus="paused" />;
