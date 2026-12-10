// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { i18n } from "@/app/i18n";
import { ProjectGitHubPage } from "./ProjectGitHubPage";

const hooks = vi.hoisted(() => ({
  useCreateThread: vi.fn(),
  useProject: vi.fn(),
  useProjectThreads: vi.fn(),
  useUpdateProject: vi.fn(),
  useDeleteProject: vi.fn(),
  useSendMessage: vi.fn(),
  useSkillsList: vi.fn(),
  useAppServerStatus: vi.fn(),
  openBrowserWindow: vi.fn(),
  githubApi: {
    discover: vi.fn(),
    issues: vi.fn(),
    issue: vi.fn(),
    pullRequest: vi.fn(),
    startIssueThread: vi.fn(),
    pullRequests: vi.fn(),
    pullRequestIssueLinks: vi.fn(),
    objectThreadLinks: vi.fn(),
    validateIssueDrafts: vi.fn(),
    createIssueDrafts: vi.fn(),
  },
}));

vi.mock("@/app-server/hooks", () => ({
  useCreateThread: hooks.useCreateThread,
  useProject: hooks.useProject,
  useProjectThreads: hooks.useProjectThreads,
  useUpdateProject: hooks.useUpdateProject,
  useDeleteProject: hooks.useDeleteProject,
  useSendMessage: hooks.useSendMessage,
  useSkillsList: hooks.useSkillsList,
}));
vi.mock("@/app-server/queries", () => ({ useAppServerStatus: hooks.useAppServerStatus }));
vi.mock("@/platform/native", () => ({ openBrowserWindow: hooks.openBrowserWindow }));
vi.mock("@/platform/github", () => ({
  githubApi: hooks.githubApi,
  GITHUB_ISSUE_PAGE_SIZE: 16,
  GITHUB_LIST_PAGE_SIZE: 16,
}));

function LocationProbe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/projects/project-1/github"]}>
        <Routes>
          <Route path="/projects/:projectId/github" element={<ProjectGitHubPage />} />
          <Route path="/chat/:threadId" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ProjectGitHubPage", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    hooks.useProject.mockReturnValue({
      data: {
        project: {
          id: "project-1",
          name: "Desktop",
          roots: [{ path: "/workspace" }],
        },
      },
      isLoading: false,
      isError: false,
    });
    hooks.useProjectThreads.mockReturnValue({ data: { data: [] } });
    hooks.useUpdateProject.mockReturnValue({ mutate: vi.fn(), isPending: false });
    hooks.useDeleteProject.mockReturnValue({ mutate: vi.fn(), isPending: false });
    hooks.useSkillsList.mockReturnValue({ data: { data: [] } });
    hooks.useCreateThread.mockReturnValue({
      error: null,
      isError: false,
      isPending: false,
      mutateAsync: vi.fn(),
    });
    hooks.useSendMessage.mockReturnValue({
      error: null,
      isError: false,
      isPending: false,
      mutateAsync: vi.fn(),
    });
    hooks.useAppServerStatus.mockReturnValue({ data: { homeDataDir: "/home/test/.ruxex" } });
    hooks.openBrowserWindow.mockReset();

    const remoteTarget = { host: "github.com", owner: "acme", repository: "desktop" };
    hooks.githubApi.discover.mockResolvedValue({
      workspaceRoot: "/workspace",
      repositoryRoot: "/workspace",
      remotes: [{ name: "origin", targets: [remoteTarget] }],
      state: "connected",
      cliVersion: "2.0.0",
    });
    hooks.githubApi.issues.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      issues: [
        {
          number: 12,
          title: "Persist selected workspace",
          body: "Keep the chosen root active.",
          state: "OPEN",
          htmlUrl: "https://github.com/acme/desktop/issues/12",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-02T00:00:00Z",
          comments: 0,
          labels: [{ name: "desktop" }],
          user: { login: "contributor" },
        },
      ],
      page: 1,
      perPage: 50,
      hasNextPage: false,
    });
    hooks.githubApi.issue.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      issue: {
        number: 12,
        title: "Persist selected workspace",
        body: "Keep the chosen root active.",
        state: "OPEN",
        htmlUrl: "https://github.com/acme/desktop/issues/12",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-02T00:00:00Z",
        comments: 0,
        labels: [{ name: "desktop" }],
        user: { login: "contributor" },
      },
      issueObject: {
        repository: { host: "github.com", owner: "acme", name: "desktop" },
        kind: "issue",
        number: 12,
      },
      comments: [],
    });
    hooks.githubApi.objectThreadLinks.mockResolvedValue([]);
    hooks.githubApi.startIssueThread.mockResolvedValue({ threadId: "thread-12", issue: {} });
    hooks.githubApi.pullRequests.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      pullRequests: [
        {
          number: 18,
          title: "Add workspace chooser",
          body: null,
          state: "OPEN",
          url: "https://github.com/acme/desktop/pull/18",
          isDraft: true,
          reviewDecision: null,
          mergeable: "MERGEABLE",
          mergeStateStatus: null,
          headRefName: "workspace-chooser",
          baseRefName: "main",
          headRefOid: "abc123",
          checksState: "SUCCESS",
        },
      ],
    });
    hooks.githubApi.pullRequest.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      pullRequest: {
        number: 18,
        title: "Add workspace chooser",
        body: null,
        state: "OPEN",
        url: "https://github.com/acme/desktop/pull/18",
        isDraft: true,
        reviewDecision: null,
        mergeable: "MERGEABLE",
        mergeStateStatus: null,
        headRefName: "workspace-chooser",
        baseRefName: "main",
        headRefOid: "abc123",
        checksState: "SUCCESS",
      },
      pullRequestObject: {
        repository: { host: "github.com", owner: "acme", name: "desktop" },
        kind: "pullRequest",
        number: 18,
      },
    });
    hooks.githubApi.pullRequestIssueLinks.mockResolvedValue([]);
    hooks.githubApi.validateIssueDrafts.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      valid: true,
      errors: [],
      warnings: [],
      duplicates: [],
      creationOrder: ["draft-1"],
    });
    hooks.githubApi.createIssueDrafts.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      created: [
        {
          draftId: "draft-1",
          number: 20,
          title: "New workspace flow",
          state: "OPEN",
          htmlUrl: "https://github.com/acme/desktop/issues/20",
        },
      ],
      remainingDraftIds: [],
      failure: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("starts an agent from a selected issue and navigates to the created thread", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Persist selected workspace/ }));
    expect(await screen.findByRole("heading", { name: "Persist selected workspace" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run with Agent" }));
    expect(await screen.findByRole("heading", { name: "Run this Issue with Agent?" })).toBeTruthy();
    const confirmationDialog = screen.getByRole("dialog", { name: "Run this Issue with Agent?" });
    fireEvent.click(within(confirmationDialog).getByRole("button", { name: "Run with Agent" }));

    await waitFor(() => expect(hooks.githubApi.startIssueThread).toHaveBeenCalled());
    expect((await screen.findByTestId("location")).textContent).toBe("/chat/thread-12");
    expect(hooks.githubApi.startIssueThread).toHaveBeenCalledWith(
      "/workspace",
      "origin",
      { host: "github.com", owner: "acme", repository: "desktop" },
      12,
      "project-1",
    );
  });

  it("uses the page heading instead of the Issue title-column label", async () => {
    renderPage();

    expect(await screen.findByRole("heading", { name: "Issues & PRs" })).toBeTruthy();
  });

  it("hides workspace and repository selectors for single choices", async () => {
    renderPage();

    expect(await screen.findByRole("button", { name: /Persist selected workspace/ })).toBeTruthy();
    expect(screen.queryByLabelText("Workspace")).toBeNull();
    expect(screen.queryByLabelText("Repository")).toBeNull();
    await waitFor(() =>
      expect(hooks.githubApi.issues).toHaveBeenCalledWith(
        "/workspace",
        "origin",
        { host: "github.com", owner: "acme", repository: "desktop" },
        "",
        "created-desc",
        1,
        16,
      ),
    );
  });

  it("shows workspace and repository selectors for multiple choices", async () => {
    const workspaceA = "/workspace/a";
    const workspaceB = "/workspace/b";
    const targetA = { host: "github.com", owner: "acme", repository: "desktop" };
    const targetB = { host: "github.com", owner: "acme", repository: "upstream" };
    hooks.useProject.mockReturnValue({
      data: {
        project: {
          id: "project-1",
          name: "Desktop",
          roots: [{ path: workspaceA }, { path: workspaceB }],
        },
      },
      isLoading: false,
      isError: false,
    });
    hooks.githubApi.discover.mockImplementation(async (workspace: string, remoteName?: string) => ({
      workspaceRoot: workspace,
      repositoryRoot: workspace,
      remotes:
        workspace === workspaceB && !remoteName
          ? [
              { name: "origin", targets: [targetA] },
              { name: "upstream", targets: [targetB] },
            ]
          : [{ name: remoteName ?? "origin", targets: [workspace === workspaceB ? targetB : targetA] }],
      state: "connected" as const,
      cliVersion: "2.0.0",
    }));
    renderPage();

    const workspaceSelect = await screen.findByLabelText("Workspace");
    fireEvent.change(workspaceSelect, { target: { value: workspaceB } });
    const repositorySelect = await screen.findByLabelText("Repository");
    fireEvent.change(repositorySelect, { target: { value: "upstream:github.com/acme/upstream" } });

    await waitFor(() =>
      expect(hooks.githubApi.issues).toHaveBeenCalledWith(workspaceB, "upstream", targetB, "", "created-desc", 1, 16),
    );
  });

  it("refetches Issues with the selected sort", async () => {
    renderPage();

    const sortSelect = await screen.findByLabelText("Sort by");
    expect(screen.getByText("Search Issues").classList.contains("sr-only")).toBe(true);
    expect(screen.getAllByText("Sort by").every((label) => label.classList.contains("sr-only"))).toBe(true);
    expect(screen.getByRole("option", { name: "Recently updated" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Newest" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Oldest" })).toBeTruthy();
    fireEvent.change(sortSelect, { target: { value: "updated-desc" } });

    await waitFor(() =>
      expect(hooks.githubApi.issues).toHaveBeenCalledWith(
        "/workspace",
        "origin",
        { host: "github.com", owner: "acme", repository: "desktop" },
        "",
        "updated-desc",
        1,
        16,
      ),
    );
  });

  it("loads Issues in 16-item pages and navigates back and forth", async () => {
    hooks.githubApi.issues.mockImplementation((_workspace, _remote, _target, _query, _sort, page = 1, perPage = 16) =>
      Promise.resolve({
        repository: { host: "github.com", owner: "acme", name: "desktop" },
        issues: Array.from({ length: perPage }, (_, index) => ({
          number: (page - 1) * perPage + index + 1,
          title: `Issue ${(page - 1) * perPage + index + 1}`,
          body: "",
          state: "OPEN",
          htmlUrl: "https://github.com/acme/desktop/issues/1",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-02T00:00:00Z",
          comments: 0,
          labels: [],
          user: null,
        })),
        page,
        perPage,
        hasNextPage: page === 1,
      }),
    );
    renderPage();

    expect(await screen.findByText("Issue 16")).toBeTruthy();
    expect(screen.queryByText("Issue 17")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));

    expect(await screen.findByText("Issue 17")).toBeTruthy();
    expect(screen.queryByText("Issue 1")).toBeNull();
    expect(hooks.githubApi.issues).toHaveBeenLastCalledWith(
      "/workspace",
      "origin",
      { host: "github.com", owner: "acme", repository: "desktop" },
      "",
      "created-desc",
      2,
      16,
    );

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(await screen.findByText("Issue 1")).toBeTruthy();
  });

  it("loads pull requests with the selected sort and state", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "PRs" }));
    const sortLabel = await screen.findByText("Sort by");
    expect(sortLabel.classList.contains("sr-only")).toBe(true);
    fireEvent.change(await screen.findByLabelText("Show PRs"), { target: { value: "closed" } });
    fireEvent.change(await screen.findByLabelText("Sort by"), { target: { value: "created-asc" } });

    await waitFor(() =>
      expect(hooks.githubApi.pullRequests).toHaveBeenCalledWith(
        "/workspace",
        "origin",
        { host: "github.com", owner: "acme", repository: "desktop" },
        "closed",
        "created-asc",
      ),
    );
  });

  it("shows 16 pull requests per page and moves to the remaining requests", async () => {
    const pullRequest = {
      number: 1,
      title: "Add workspace chooser",
      body: null,
      state: "OPEN",
      url: "https://github.com/acme/desktop/pull/1",
      isDraft: false,
      reviewDecision: null,
      mergeable: "MERGEABLE",
      mergeStateStatus: "CLEAN",
      headRefName: "feature",
      baseRefName: "main",
      headRefOid: "abc123",
      checksState: "none",
    };
    hooks.githubApi.pullRequests.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      pullRequests: Array.from({ length: 17 }, (_, index) => ({
        ...pullRequest,
        number: index + 1,
        title: `Pull request ${index + 1}`,
        url: `https://github.com/acme/desktop/pull/${index + 1}`,
      })),
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "PRs" }));

    expect(await screen.findByText("Pull request 16")).toBeTruthy();
    expect(screen.queryByText("Pull request 17")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Pull request 17")).toBeTruthy();
    expect(screen.queryByText("Pull request 1")).toBeNull();
  });

  it("announces when the Issue list is loading", async () => {
    hooks.githubApi.issues.mockImplementation(() => new Promise(() => {}));
    renderPage();

    expect(await screen.findByRole("status", { name: "Loading Issues" })).toBeTruthy();
  });

  it("shows a query-specific empty state and clears the Issue search", async () => {
    hooks.githubApi.issues.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      issues: [],
      page: 1,
      perPage: 50,
      hasNextPage: false,
    });
    renderPage();

    const search = await screen.findByRole("textbox", { name: "Search Issues" });
    fireEvent.change(search, { target: { value: "missing" } });

    expect(await screen.findByText("No Issues match “missing”.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));

    await waitFor(() => expect(search).toHaveProperty("value", ""));
  });

  it("uses the selected pull request state in the empty message", async () => {
    hooks.githubApi.pullRequests.mockResolvedValue({
      repository: { host: "github.com", owner: "acme", name: "desktop" },
      pullRequests: [],
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "PRs" }));
    expect(await screen.findByText("No open PRs.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Show PRs"), { target: { value: "closed" } });

    expect(await screen.findByText("No closed PRs.")).toBeTruthy();
  });

  it("loads pull requests for the chosen state and shows review and check information", async () => {
    renderPage();
    const pullRequestsTab = await screen.findByRole("button", { name: "PRs" });
    fireEvent.click(pullRequestsTab);
    await waitFor(() => expect(pullRequestsTab.getAttribute("aria-pressed")).toBe("true"));

    expect(await screen.findByText("Add workspace chooser")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Add workspace chooser/ }));
    await waitFor(() =>
      expect(hooks.githubApi.pullRequest).toHaveBeenCalledWith(
        "/workspace",
        "origin",
        { host: "github.com", owner: "acme", repository: "desktop" },
        18,
      ),
    );
    expect(await screen.findByText("SUCCESS")).toBeTruthy();
    expect(await screen.findByText("MERGEABLE")).toBeTruthy();
    expect(await screen.findAllByText("Draft")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Show PRs"), { target: { value: "closed" } });

    await waitFor(() =>
      expect(hooks.githubApi.pullRequests).toHaveBeenCalledWith(
        "/workspace",
        "origin",
        { host: "github.com", owner: "acme", repository: "desktop" },
        "closed",
        "created-desc",
      ),
    );
  });

  it("validates issue drafts before creating and reports the created issue", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Review Issue drafts" }));
    fireEvent.change(screen.getByLabelText("Issue draft JSON"), {
      target: { value: JSON.stringify([{ draftId: "draft-1", title: "New workspace flow", body: "Details" }]) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Validate drafts" }));

    expect(await screen.findByText("Drafts are ready for review.")).toBeTruthy();
    expect(hooks.githubApi.validateIssueDrafts).toHaveBeenCalledWith(
      "/workspace",
      "origin",
      { host: "github.com", owner: "acme", repository: "desktop" },
      [{ draftId: "draft-1", title: "New workspace flow", body: "Details" }],
    );
    fireEvent.click(screen.getByRole("button", { name: "Create approved Issues" }));

    expect(await screen.findByText("Created 1 Issue")).toBeTruthy();
    expect(hooks.githubApi.createIssueDrafts).toHaveBeenCalledWith(
      "/workspace",
      "origin",
      { host: "github.com", owner: "acme", repository: "desktop" },
      [{ draftId: "draft-1", title: "New workspace flow", body: "Details" }],
      false,
      undefined,
    );
  });
});
