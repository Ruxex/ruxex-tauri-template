import type { Story } from "@ruxex/component-catalog";

import { appServerQueryKeys } from "@/app-server/query-keys";
import { CatalogQueryProvider, CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { ChatSearchBox } from "./ChatSearchBox";

export default { title: "Composite / Chats / Chat Search Box" };

const searchParams = {
  searchTerm: "compiler",
  limit: 50,
  sortKey: "recency_at" as const,
  sortDirection: "desc" as const,
};

const matchingThread = {
  id: "thread-search",
  name: "Fix the compiler error",
  preview: "Investigate the compiler output and update the parser.",
  updatedAt: 1_700_000_000,
} as never;

export const Empty: Story = () => (
  <CatalogSurface>
    <ChatSearchBox onSelect={() => undefined} />
  </CatalogSurface>
);

export const Results: Story = () => (
  <CatalogQueryProvider
    seeds={[
      { queryKey: appServerQueryKeys.status, data: { ready: true } },
      {
        queryKey: appServerQueryKeys.threadSearch(searchParams),
        data: {
          data: [{ thread: matchingThread, snippet: "compiler output and parser" }],
          nextCursor: null,
          backwardsCursor: null,
        },
      },
    ]}
  >
    <CatalogSurface>
      <ChatSearchBox initialSearchTerm="compiler" onSelect={() => undefined} />
    </CatalogSurface>
  </CatalogQueryProvider>
);
