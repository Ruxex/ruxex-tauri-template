import type { Story } from "@ruxex/component-catalog";

import { CatalogQueryProvider, CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { appServerQueryKeys } from "@/app-server/query-keys";
import { SubagentsSection } from "./SubagentsSection";

export default { title: "Composite / Thread Summary / Subagents Section" };

export const Empty: Story = () => (
  <CatalogQueryProvider
    seeds={[
      { queryKey: appServerQueryKeys.status, data: { ready: true } },
      {
        queryKey: appServerQueryKeys.subagentThreadList("thread-catalog"),
        data: { data: [], nextCursor: null, backwardsCursor: null },
      },
    ]}
  >
    <CatalogSurface>
      <SubagentsSection onSelect={() => undefined} parentThreadId="thread-catalog" selectedThreadId={null} />
    </CatalogSurface>
  </CatalogQueryProvider>
);
