import type { Story } from "@ruxex/component-catalog";
import { ThreadSummaryPanel } from "./ThreadSummaryPanel";

export default { title: "C Pattern / Thread Summary / Thread Summary Panel" };

const tokenUsage = {
  total: {
    totalTokens: 123456,
    inputTokens: 100000,
    cachedInputTokens: 12000,
    cacheWriteInputTokens: 1000,
    outputTokens: 23456,
    reasoningOutputTokens: 3456,
  },
  last: {
    totalTokens: 4567,
    inputTokens: 3000,
    cachedInputTokens: 400,
    cacheWriteInputTokens: 100,
    outputTokens: 1567,
    reasoningOutputTokens: 200,
  },
  totalAmount: 0.42,
  lastAmount: 0.03,
  modelContextWindow: 200000,
};

const subagents = ["Atlas", "Beacon", "Cipher", "Delta", "Echo", "Fable", "Grove", "Harbor", "Indigo", "Juniper"].map(
  (label, index) => ({
    threadId: `subagent-${index}`,
    label,
    role: null,
    task: "",
    status: "done" as const,
    summary: null,
    updatedAt: index,
    waitingForApproval: false,
  }),
);

export const Loaded: Story = () => (
  <div className="@container/chat -ml-[20rem] grid w-[80rem] grid-cols-[minmax(0,1fr)_18rem]">
    <ThreadSummaryPanel
      tokenUsage={tokenUsage}
      gitDiff={{ added: 42, deleted: 18, files: 2 }}
      subagents={subagents}
      onOpenTerminal={() => {}}
      onOpenExplorer={() => {}}
      onOpenWorkspace={() => {}}
      onOpenEditor={async () => {}}
      workspacePath="/workspace/ruxex"
      threadId="thread-1"
    />
  </div>
);

export const GitOnly: Story = () => (
  <ThreadSummaryPanel tokenUsage={null} gitDiff={{ added: 42, deleted: 18, files: 2 }} />
);
