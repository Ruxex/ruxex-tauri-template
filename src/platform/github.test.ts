import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { githubApi, type GitHubIssueDraft, type GitHubObject, type GitHubRemoteTarget } from "./github";

describe("GitHub Tauri command adapters", () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue(undefined);
  });

  it("preserves command names, backend field names, defaults, and confirmation flags", async () => {
    const remoteTarget: GitHubRemoteTarget = {
      host: "github.com",
      owner: "acme",
      repository: "desktop",
    };
    const object: GitHubObject = {
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      kind: "issue",
      number: 12,
    };
    const thread = { appServerConnectionId: "local:/home/user/.ruxex", threadId: "thread-7" };
    const drafts: GitHubIssueDraft[] = [{ draftId: "draft-1", title: "Ship feature", body: "Details" }];
    const createPullRequest = {
      workspace: "/workspace",
      remoteName: "origin",
      remoteTarget,
      baseBranch: "main",
      title: "Ship feature",
      body: "Details",
      draft: true,
      relatedIssues: [12],
      confirmed: true as const,
      thread,
    };

    await githubApi.discover("/workspace");
    await githubApi.discover("/workspace", "origin", remoteTarget);
    await githubApi.issues("/workspace", "origin", remoteTarget);
    await githubApi.issues("/workspace", "origin", remoteTarget, "crash");
    await githubApi.issues("/workspace", "origin", remoteTarget, "crash", "updated-desc");
    await githubApi.issues("/workspace", "origin", remoteTarget, "crash", "updated-desc", 2, 16);
    await githubApi.issue("/workspace", "origin", remoteTarget, 12);
    await githubApi.startIssueThread("/workspace", "origin", remoteTarget, 12, "project-3");
    await githubApi.pullRequests("/workspace", "origin", remoteTarget);
    await githubApi.pullRequests("/workspace", "origin", remoteTarget, "closed");
    await githubApi.pullRequests("/workspace", "origin", remoteTarget, "closed", "created-asc");
    await githubApi.pullRequest("/workspace", "origin", remoteTarget, 13);
    await githubApi.preparePullRequest("/workspace", "origin", remoteTarget);
    await githubApi.preparePullRequest("/workspace", "origin", remoteTarget, "release");
    await githubApi.createPullRequest(createPullRequest);
    await githubApi.gitContext("/workspace");
    await githubApi.threadLinks(thread);
    await githubApi.objectThreadLinks(object);
    await githubApi.pullRequestIssueLinks({ ...object, kind: "pullRequest", number: 13 });
    await githubApi.validateIssueDrafts("/workspace", "origin", remoteTarget, drafts);
    await githubApi.createIssueDrafts("/workspace", "origin", remoteTarget, drafts, true, thread);
    await githubApi.createIssueDrafts("/workspace", "origin", remoteTarget, drafts, false);

    expect(invoke.mock.calls).toEqual([
      ["github_workspace_discover", { workspace: "/workspace", remoteName: null, remoteTarget: null }],
      ["github_workspace_discover", { workspace: "/workspace", remoteName: "origin", remoteTarget }],
      [
        "github_issue_list",
        {
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget,
          issueState: "open",
          query: null,
          sort: "created-desc",
          page: 1,
          perPage: 16,
        },
      ],
      [
        "github_issue_list",
        {
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget,
          issueState: "open",
          query: "crash",
          sort: "created-desc",
          page: 1,
          perPage: 16,
        },
      ],
      [
        "github_issue_list",
        {
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget,
          issueState: "open",
          query: "crash",
          sort: "updated-desc",
          page: 1,
          perPage: 16,
        },
      ],
      [
        "github_issue_list",
        {
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget,
          issueState: "open",
          query: "crash",
          sort: "updated-desc",
          page: 2,
          perPage: 16,
        },
      ],
      ["github_issue_read", { workspace: "/workspace", remoteName: "origin", remoteTarget, number: 12 }],
      [
        "github_issue_thread_start",
        { workspace: "/workspace", remoteName: "origin", remoteTarget, number: 12, projectId: "project-3" },
      ],
      [
        "github_pull_request_list",
        { workspace: "/workspace", remoteName: "origin", remoteTarget, state: "open", sort: "created-desc" },
      ],
      [
        "github_pull_request_list",
        { workspace: "/workspace", remoteName: "origin", remoteTarget, state: "closed", sort: "created-desc" },
      ],
      [
        "github_pull_request_list",
        { workspace: "/workspace", remoteName: "origin", remoteTarget, state: "closed", sort: "created-asc" },
      ],
      ["github_pull_request_read", { workspace: "/workspace", remoteName: "origin", remoteTarget, number: 13 }],
      [
        "github_pull_request_prepare",
        { workspace: "/workspace", remoteName: "origin", remoteTarget, baseBranch: null },
      ],
      [
        "github_pull_request_prepare",
        { workspace: "/workspace", remoteName: "origin", remoteTarget, baseBranch: "release" },
      ],
      ["github_pull_request_create", createPullRequest],
      ["git_workspace_context", { workspace: "/workspace" }],
      ["github_thread_links_list", { thread }],
      ["github_object_thread_links_list", { object }],
      ["github_pull_request_issue_links_list", { pullRequest: { ...object, kind: "pullRequest", number: 13 } }],
      ["github_issue_drafts_validate", { workspace: "/workspace", remoteName: "origin", remoteTarget, drafts }],
      [
        "github_issue_drafts_create",
        {
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget,
          drafts,
          confirmed: true,
          allowDuplicates: true,
          thread,
        },
      ],
      [
        "github_issue_drafts_create",
        {
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget,
          drafts,
          confirmed: true,
          allowDuplicates: false,
          thread: null,
        },
      ],
    ]);
  });
});
