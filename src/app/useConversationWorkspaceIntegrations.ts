import { useQuery } from "@tanstack/react-query";
import { useAppServerStatus } from "@/app-server/queries";
import { githubApi, type GitHubThreadLink } from "@/platform/github";
import { openBrowserWindow, openWorkspaceFolder, openWorkspaceInEditor } from "@/platform/native";
import { getEditorCommandPreference } from "./ui-preferences";

export function useConversationWorkspaceIntegrations(threadId: string, workspacePath: string | null | undefined) {
  const appServerStatus = useAppServerStatus();
  const appServerHomeDataDir = appServerStatus.data?.homeDataDir;
  const workspaceContext = useQuery({
    queryKey: ["git", "workspace-context", workspacePath],
    queryFn: () => {
      if (!workspacePath) throw new Error("Thread has no workspace.");
      return githubApi.gitContext(workspacePath);
    },
    enabled: Boolean(workspacePath),
    retry: false,
  });
  const githubThreadLinks = useQuery({
    queryKey: ["github", "thread-links", appServerHomeDataDir, threadId],
    queryFn: () => {
      if (!appServerHomeDataDir) throw new Error("App Server data directory is unavailable.");
      return githubApi.threadLinks({ appServerConnectionId: `local:${appServerHomeDataDir}`, threadId });
    },
    enabled: Boolean(appServerHomeDataDir && threadId),
    retry: false,
  });

  function openGitHubLink(link: GitHubThreadLink) {
    const { host, owner, name } = link.object.repository;
    const kind = link.object.kind === "issue" ? "issues" : "pull";
    void openBrowserWindow(`https://${host}/${owner}/${name}/${kind}/${link.object.number}`);
  }
  function openFolder() {
    if (workspacePath) {
      void openWorkspaceFolder(workspacePath).catch((error) => {
        console.error("Unable to open workspace in file manager.", error);
      });
    }
  }
  async function openEditor() {
    if (workspacePath) await openWorkspaceInEditor(workspacePath, getEditorCommandPreference());
  }
  return {
    branch: workspaceContext.data?.branch ?? null,
    githubLinks: githubThreadLinks.data ?? [],
    openGitHubLink,
    openFolder: workspacePath ? openFolder : undefined,
    openEditor: workspacePath ? openEditor : undefined,
  };
}
