import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { useNativeModalDialog } from "@/components/b-control/common/useNativeModalDialog";
import { ThreadPullRequestActionView, type ThreadPullRequestActionViewProps } from "./ThreadPullRequestActionView";

export default { title: "C Pattern / Thread Summary / Thread Pull Request Action" };

function Example({ dirty = false }: { dirty?: boolean }) {
  const [open, setOpen] = useState(false);
  const [, setRemoteKey] = useState("");
  const [title, setTitle] = useState("Improve the catalog");
  const [body, setBody] = useState("## Summary\n\n- Improve component examples");
  const [baseBranch, setBaseBranch] = useState("main");
  const [relatedIssues, setRelatedIssues] = useState("");
  const [draft, setDraft] = useState(false);
  const dialogRef = useNativeModalDialog(open);
  const target = { host: "github.com", owner: "example", repository: "project" };
  const remotes = [{ name: "origin", targets: [target] }];
  const tokens = relatedIssues.trim() ? relatedIssues.trim().split(/[ ,]+/) : [];
  const preparation = {
    repository: { host: "github.com", owner: "example", name: "project" },
    workspaceRoot: "/workspace",
    repositoryRoot: "/workspace",
    branch: "catalog",
    baseBranch: "main",
    headCommit: "1234567",
    aheadCommits: 1,
    commitSummaries: ["Improve the catalog"],
    branchDiffSummary: "2 files changed",
    hasUncommittedChanges: dirty,
    uncommittedDiff: null,
  };
  const state: ThreadPullRequestActionViewProps = {
    open,
    setOpen,
    setRemoteKey,
    title,
    setTitle,
    body,
    setBody,
    baseBranch,
    setBaseBranch,
    relatedIssues,
    setRelatedIssues,
    draft,
    setDraft,
    dialogRef,
    relatedIssueTokens: tokens,
    relatedIssuesValid: tokens.every((value) => /^\d+$/.test(value) && Number(value) > 0),
    remotes,
    selected: { remoteName: "origin", target },
    activeDiscovery: {
      workspaceRoot: "/workspace",
      repositoryRoot: "/workspace",
      state: "connected",
      remotes,
      cliVersion: "2.0",
    },
    prepare: {
      data: preparation,
      error: null,
      isError: false,
      isPending: false,
      mutate: () => undefined,
      reset: () => undefined,
    },
    create: { error: null, isError: false, isPending: false, mutate: () => undefined, reset: () => undefined },
    begin: () => setOpen(true),
  };
  return <ThreadPullRequestActionView {...state} />;
}

export const Ready: Story = () => <Example />;
export const UncommittedChanges: Story = () => <Example dirty />;
