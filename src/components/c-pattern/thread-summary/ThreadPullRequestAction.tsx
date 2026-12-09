import { useThreadPullRequestAction } from "@/app/useThreadPullRequestAction";
import { ThreadPullRequestActionView } from "./ThreadPullRequestActionView";

export function ThreadPullRequestAction({ workspace, threadId }: { workspace: string; threadId: string }) {
  const state = useThreadPullRequestAction(workspace, threadId);
  return <ThreadPullRequestActionView {...state} />;
}
