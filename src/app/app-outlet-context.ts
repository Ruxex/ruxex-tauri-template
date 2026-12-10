import type { GitDiffReviewTarget } from "@/components/c-pattern/git-diff/GitDiffReviewPane";

export type AppOutletContext = {
  openThreadDiff: (target: GitDiffReviewTarget) => void;
  openThreadTerminal: (target: { threadId: string; cwd: string | null }) => void;
  openThreadExplorer: (target: { threadId: string; workspace: string }) => void;
  openSubagentChat: (target: { threadId: string; label: string }) => void;
};
