import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { ChatSearchBoxView } from "./ChatSearchBoxView";

export default { title: "C Pattern / Chats / Chat Search Box" };

const matchingThread = {
  id: "thread-search",
  name: "Fix the compiler error",
  preview: "Investigate the compiler output and update the parser.",
  updatedAt: 1_700_000_000,
} as never;

function Example({
  initialSearchTerm,
  loading = false,
  failure = false,
}: {
  initialSearchTerm: string;
  loading?: boolean;
  failure?: boolean;
}) {
  const [term, setTerm] = useState(initialSearchTerm);
  const rows =
    !loading && !failure && "fix the compiler error".includes(term.trim().toLowerCase()) && term.trim()
      ? [{ thread: matchingThread, snippet: "compiler output and parser" }]
      : [];
  return (
    <CatalogSurface>
      <ChatSearchBoxView
        searchTerm={term}
        debouncedSearchTerm={term}
        onSearchTermChange={setTerm}
        results={{
          data: { data: rows, nextCursor: null, backwardsCursor: null },
          isLoading: loading,
          isError: failure,
          error: failure ? new Error("Search failed") : null,
        }}
        onSelect={() => undefined}
      />
    </CatalogSurface>
  );
}

export const Empty: Story = () => <Example initialSearchTerm="" />;
export const Results: Story = () => <Example initialSearchTerm="compiler" />;
export const NoMatches: Story = () => <Example initialSearchTerm="missing" />;
export const Loading: Story = () => <Example initialSearchTerm="compiler" loading />;
export const ErrorState: Story = () => <Example initialSearchTerm="compiler" failure />;
