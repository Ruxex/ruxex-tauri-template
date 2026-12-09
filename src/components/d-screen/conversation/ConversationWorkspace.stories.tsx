import type { Story } from "@ruxex/component-catalog";
import { useRef, useState } from "react";
import { CatalogQueryProvider, CatalogSurface } from "../../../../.catalog/support/catalog-providers";
import { catalogComposerActions } from "../../../../.catalog/support/composer-actions";
import { appServerQueryKeys } from "@/app-server/query-keys";
import { ChatActivityTimeline } from "@/components/c-pattern/chats/ChatActivityTimeline";
import { ThreadSummaryPanel } from "@/components/c-pattern/thread-summary/ThreadSummaryPanel";
import { Composer } from "../../c-pattern/conversation/Composer";
import { ConversationMinimap } from "../../c-pattern/conversation/ConversationMinimap";
import { ConversationWorkspaceState, ConversationWorkspaceView } from "./ConversationWorkspaceView";
import type { ConversationViewItem } from "../../c-pattern/conversation/conversation-model";

export default { title: "D Screen / Conversation / Conversation Workspace" };

export const LoadingConversation: Story = () => (
  <CatalogSurface>
    <ConversationWorkspaceState state="loading" />
  </CatalogSurface>
);

export const LoadedConversation: Story = () => {
  const timelineRef = useRef<HTMLElement | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [items, setItems] = useState<ConversationViewItem[]>([
    {
      id: "user-catalog",
      turnId: "turn-catalog",
      type: "userMessage",
      category: "message",
      title: "You",
      text: "Review the current component catalog.",
      editable: true,
    },
    {
      id: "assistant-catalog",
      turnId: "turn-catalog",
      type: "agentMessage",
      category: "message",
      title: "Assistant",
      text: "I found a few opportunities to clarify loading, error, and empty states.",
    },
  ]);
  return (
    <CatalogQueryProvider
      seeds={[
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
      ]}
    >
      <CatalogSurface>
        <ConversationWorkspaceView
          hasMinimap
          minimap={<ConversationMinimap items={items} timelineRef={timelineRef} />}
          alerts={null}
          timeline={
            <ChatActivityTimeline
              connected
              items={items}
              timelineRef={timelineRef}
              pendingRequests={[]}
              onAtBottomChange={setIsAtBottom}
              onReject={async () => undefined}
              onResolve={async () => undefined}
              onEdit={async (item, text) =>
                setItems((current) => current.map((entry) => (entry.id === item.id ? { ...entry, text } : entry)))
              }
            />
          }
          goal={null}
          queue={null}
          composer={
            <Composer
              threadId="thread-catalog"
              activeTurnId={null}
              actions={{
                ...catalogComposerActions,
                submit: async (submission) => {
                  if (submission.kind !== "send") return;
                  const text = submission.params.input
                    .filter((input) => input.type === "text")
                    .map((input) => input.text)
                    .join("\n");
                  if (text)
                    setItems((current) => [
                      ...current,
                      {
                        id: `user-${current.length}`,
                        turnId: `turn-${current.length}`,
                        type: "userMessage",
                        category: "message",
                        title: "You",
                        text,
                        editable: true,
                      },
                    ]);
                },
              }}
            />
          }
          summary={<ThreadSummaryPanel tokenUsage={null} gitDiff={{ added: 42, deleted: 18, files: 2 }} />}
          isAtBottom={isAtBottom}
          onScrollToBottom={() =>
            timelineRef.current?.scrollTo({ top: timelineRef.current.scrollHeight, behavior: "smooth" })
          }
        />
      </CatalogSurface>
    </CatalogQueryProvider>
  );
};

export const ErrorState: Story = () => {
  const [retrying, setRetrying] = useState(false);
  return (
    <CatalogSurface>
      <ConversationWorkspaceState state="error" retrying={retrying} onRetry={() => setRetrying(true)} />
    </CatalogSurface>
  );
};
