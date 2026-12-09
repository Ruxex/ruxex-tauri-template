import type { Story } from "@ruxex/component-catalog";
import { useQueryClient } from "@tanstack/react-query";
import { CatalogProjectDialog } from "../../../../.catalog/support/CatalogProjectDialog";
import { CatalogQueryProvider } from "../../../../.catalog/support/catalog-providers";
import { appServerQueryKeys } from "@/app-server/query-keys";
import { NewChatComposer, type NewChatActions } from "./NewChatComposer";

export default { title: "Composite / Chat / New Chat Composer" };
const actions: NewChatActions = {
  createWorkspace: async () => "/workspace/demo",
  createThread: {
    isPending: false,
    error: null,
    mutateAsync: async () => ({
      thread: { id: "thread-catalog" },
      model: "catalog-model",
      reasoningEffort: null,
    }),
  },
  sendMessage: { isPending: false, error: null, mutateAsync: async () => undefined },
  setGoal: { isPending: false, error: null, mutateAsync: async () => undefined },
};
const project = { id: "project-catalog", name: "Example project", roots: [{ path: "/workspace/example" }] };
const projectListKey = [...appServerQueryKeys.projects, "list", "all", { sortKey: "position", sortDirection: "asc" }];
const seeds = [
  {
    queryKey: projectListKey,
    data: { data: [project], nextCursor: null },
  },
  { queryKey: appServerQueryKeys.project("project-catalog"), data: { project } },
  {
    queryKey: appServerQueryKeys.models,
    data: {
      data: [
        {
          id: "catalog-model",
          model: "catalog-model",
          displayName: "Catalog model",
          hidden: false,
          isDefault: true,
          supportedReasoningEfforts: [{ reasoningEffort: "medium", description: "Balanced" }],
          defaultReasoningEffort: "medium",
        },
      ],
      nextCursor: null,
    },
  },
];

function Demo({ projectId }: { projectId?: string }) {
  const queryClient = useQueryClient();
  return (
    <NewChatComposer
      projectId={projectId}
      actions={actions}
      renderProjectDialog={(onClose, onCreated) => (
        <CatalogProjectDialog
          onClose={onClose}
          onCreated={onCreated}
          onCreate={({ id, name, root, metadata }) => {
            const created = { id, name, metadata, roots: root ? [{ path: root }] : [] };
            queryClient.setQueryData(projectListKey, { data: [project, created], nextCursor: null });
            queryClient.setQueryData(appServerQueryKeys.project(id), { project: created });
          }}
        />
      )}
    />
  );
}
function Example({ projectId }: { projectId?: string }) {
  return (
    <CatalogQueryProvider seeds={seeds}>
      <Demo projectId={projectId} />
    </CatalogQueryProvider>
  );
}
export const Empty: Story = () => <Example />;
export const ForProject: Story = () => <Example projectId="project-catalog" />;
