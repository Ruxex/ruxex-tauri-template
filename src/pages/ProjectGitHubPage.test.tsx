// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { i18n } from "@/app/i18n";
import { ProjectGitHubPage } from "./ProjectGitHubPage";

const hooks = vi.hoisted(() => ({
  useCreateThread: vi.fn(),
  useProject: vi.fn(),
  useProjectThreads: vi.fn(),
  useSendMessage: vi.fn(),
  useSkillsList: vi.fn(),
  useAppServerStatus: vi.fn(),
  openBrowserWindow: vi.fn(),
  githubApi: {
    discover: vi.fn(),
    issues: vi.fn(),
    issue: vi.fn(),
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
  useSendMessage: hooks.useSendMessage,
  useSkillsList: hooks.useSkillsList,
}));
vi.mock("@/app-server/queries", () => ({ useAppServerStatus: hooks.useAppServerStatus }));
vi.mock("@/platform/native", () => ({ openBrowserWindow: hooks.openBrowserWindow }));
vi.mock("@/platform/github", () => ({ githubApi: hooks.githubApi }));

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
    fireEvent.click(screen.getByRole("button", { name: "Start Agent from Issue" }));

    expect((await screen.findByTestId("location")).textContent).toBe("/chat/thread-12");
    expect(hooks.githubApi.startIssueThread).toHaveBeenCalledWith(
      "/workspace",
      "origin",
      { host: "github.com", owner: "acme", repository: "desktop" },
      12,
      "project-1",
    );
  });

  it("loads pull requests for the chosen state and shows review and check information", async () => {
    renderPage();
    const pullRequestsTab = await screen.findByRole("button", { name: "Pull requests" });
    fireEvent.click(pullRequestsTab);
    await waitFor(() => expect(pullRequestsTab.getAttribute("aria-pressed")).toBe("true"));

    expect(await screen.findByRole("table", { name: "Pull requests" })).toBeTruthy();
    expect(await screen.findByText("Add workspace chooser")).toBeTruthy();
    expect(screen.getByText("SUCCESS")).toBeTruthy();
    expect(screen.getByText("MERGEABLE")).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Show pull requests"), { target: { value: "closed" } });

    await waitFor(() =>
      expect(hooks.githubApi.pullRequests).toHaveBeenCalledWith(
        "/workspace",
        "origin",
        { host: "github.com", owner: "acme", repository: "desktop" },
        "closed",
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

    expect((await screen.findByRole("status")).textContent).toContain("Created 1 Issue");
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
