import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { ThreadListRowView, ThreadListView } from "@/components/c-pattern/sidebar/ThreadListView";
import { ChatSearchBoxView } from "./ChatSearchBoxView";
import { ChatSidebarSectionsView } from "./ChatSidebarSectionsView";

export default { title: "C Pattern / Chats / Chat Sidebar Sections" };
const project = { id: "project-catalog", name: "Example project" } as never;
const thread = {
  id: "thread-catalog",
  name: "Catalog review",
  preview: "Check the components",
  updatedAt: 1_700_000_000,
};

function Example({ populated = false, loading = false }: { populated?: boolean; loading?: boolean }) {
  const [term, setTerm] = useState("");
  const [archived, setArchived] = useState(false);
  const rows =
    populated && term && "catalog review".includes(term.toLowerCase())
      ? [{ thread: thread as never, snippet: "Check the components" }]
      : [];
  const list = () => (
    <ThreadListView
      isLoading={false}
      isError={false}
      isFetching={false}
      isEmpty={!populated || archived}
      onRetry={() => undefined}
    >
      <ThreadListRowView thread={thread} onArchive={() => setArchived(true)} />
    </ThreadListView>
  );
  return (
    <div className="h-[32rem] w-80 bg-base-100 p-4">
      <ChatSidebarSectionsView
        projects={{
          data: { data: populated ? [project] : [], nextCursor: null },
          isLoading: loading,
          isError: false,
          isFetching: false,
        }}
        onRetry={() => undefined}
        renderThreadList={list}
        search={
          <ChatSearchBoxView
            searchTerm={term}
            debouncedSearchTerm={term}
            onSearchTermChange={setTerm}
            results={{
              data: { data: rows, nextCursor: null, backwardsCursor: null },
              isLoading: false,
              isError: false,
              error: null,
            }}
            onSelect={() => undefined}
          />
        }
      />
    </div>
  );
}
export const EmptyProjects: Story = () => <Example />;
export const Populated: Story = () => <Example populated />;
export const Loading: Story = () => <Example loading />;
