import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import type { SubagentRow } from "./subagent-model";
import { SubagentsSectionView } from "./SubagentsSectionView";

export default { title: "Composite / Thread Summary / Subagents Section" };

const rows: SubagentRow[] = [
  {
    threadId: "review",
    label: "Review helper",
    role: null,
    task: "Review the changes",
    status: "active",
    summary: null,
    updatedAt: 0,
    waitingForApproval: true,
  },
  {
    threadId: "test",
    label: "Test helper",
    role: null,
    task: "Check the test suite",
    status: "done",
    summary: null,
    updatedAt: 0,
    waitingForApproval: false,
  },
];

function Example({ state }: { state: "loading" | "error" | "empty" | "ready" }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <CatalogSurface>
      <SubagentsSectionView
        rows={state === "ready" ? rows : []}
        isLoading={state === "loading"}
        isError={state === "error"}
        selectedThreadId={selected}
        onSelect={setSelected}
      />
    </CatalogSurface>
  );
}

export const Empty: Story = () => <Example state="empty" />;
export const Loading: Story = () => <Example state="loading" />;
export const ErrorState: Story = () => <Example state="error" />;
export const Agents: Story = () => <Example state="ready" />;
