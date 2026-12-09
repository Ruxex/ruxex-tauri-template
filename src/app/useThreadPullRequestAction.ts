import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAppServerStatus } from "@/app-server/queries";
import { useNativeModalDialog } from "@/components/b-control/common/useNativeModalDialog";
import { githubApi } from "@/platform/github";
import { openBrowserWindow } from "@/platform/native";

export function useThreadPullRequestAction(workspace: string, threadId: string) {
  const { t } = useTranslation("github");
  const queryClient = useQueryClient();
  const status = useAppServerStatus();
  const [open, setOpen] = useState(false);
  const [remoteKey, setRemoteKey] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [relatedIssues, setRelatedIssues] = useState("");
  const [draft, setDraft] = useState(false);
  const dialogRef = useNativeModalDialog(open);
  const relatedIssueTokens = relatedIssues.trim() ? relatedIssues.trim().split(/[ ,]+/) : [];
  const relatedIssuesValid = relatedIssueTokens.every((value) => /^\d+$/.test(value) && Number(value) > 0);
  const discovery = useQuery({
    queryKey: ["github", "discovery", workspace],
    queryFn: () => githubApi.discover(workspace),
    enabled: Boolean(workspace),
    retry: false,
  });
  const remotes = discovery.data?.remotes ?? [];
  const selected = useMemo(() => {
    const all = remotes.flatMap((remote) => remote.targets.map((target) => ({ remoteName: remote.name, target })));
    return (
      all.find(
        ({ remoteName, target }) => remoteKey === `${remoteName}:${target.host}/${target.owner}/${target.repository}`,
      ) ?? (all.length === 1 ? all[0] : null)
    );
  }, [remoteKey, remotes]);
  const selectedDiscovery = useQuery({
    queryKey: ["github", "discovery-selected", workspace, selected?.remoteName, selected?.target],
    queryFn: () => {
      if (!selected) throw new Error("Select a repository remote.");
      return githubApi.discover(workspace, selected.remoteName, selected.target);
    },
    enabled: Boolean(selected),
    retry: false,
  });
  const activeDiscovery = selected ? selectedDiscovery.data : discovery.data;
  const prepare = useMutation({
    mutationFn: () => {
      if (!selected) throw new Error(t("chooseRepository"));
      return githubApi.preparePullRequest(workspace, selected.remoteName, selected.target);
    },
    onSuccess: (result) => {
      setBaseBranch(result.baseBranch);
      setTitle(result.commitSummaries[0] ?? result.branch);
      setBody(
        result.commitSummaries.length
          ? `## Summary\n\n${result.commitSummaries.map((summary) => `- ${summary}`).join("\n")}\n`
          : "## Summary\n\n",
      );
    },
  });
  const create = useMutation({
    mutationFn: () => {
      const preparation = prepare.data;
      if (!preparation || !selected) throw new Error(t("prepareFirst"));
      const issues = relatedIssueTokens.map(Number);
      return githubApi.createPullRequest({
        workspace,
        remoteName: selected.remoteName,
        remoteTarget: selected.target,
        baseBranch,
        title,
        body,
        draft,
        relatedIssues: issues,
        confirmed: true,
        ...(status.data?.homeDataDir
          ? { thread: { appServerConnectionId: `local:${status.data.homeDataDir}`, threadId } }
          : {}),
      });
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({
        queryKey: ["github", "thread-links", status.data?.homeDataDir, threadId],
      });
      setOpen(false);
      void openBrowserWindow(result.pullRequest.url);
    },
  });

  function begin() {
    setOpen(true);
    if (selected) prepare.mutate();
  }

  return {
    open,
    setOpen,
    remoteKey,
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
    relatedIssueTokens,
    relatedIssuesValid,
    remotes,
    selected,
    activeDiscovery,
    prepare,
    create,
    begin,
  };
}
