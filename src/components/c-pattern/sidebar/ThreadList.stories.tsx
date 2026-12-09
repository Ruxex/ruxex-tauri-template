import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { ThreadListRowView, ThreadListView } from "./ThreadListView";

export default { title: "C Pattern / Sidebar / Thread List" };

function Example({ state }: { state: "empty" | "loading" | "error" | "populated" }) {
  const [archived, setArchived] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const thread = {
    id: "thread-catalog",
    name: "Improve the component catalog",
    preview: "Review states and responsive behavior.",
    updatedAt: 1_700_000_000,
  };
  return (
    <CatalogSurface>
      <ThreadListView
        isLoading={state === "loading"}
        isError={state === "error"}
        isFetching={retrying}
        isEmpty={state === "empty" || archived}
        onRetry={() => setRetrying(true)}
      >
        <ThreadListRowView thread={thread} selected onArchive={() => setArchived(true)} />
      </ThreadListView>
    </CatalogSurface>
  );
}

export const Empty: Story = () => <Example state="empty" />;
export const Loading: Story = () => <Example state="loading" />;
export const ErrorState: Story = () => <Example state="error" />;
export const Populated: Story = () => <Example state="populated" />;
