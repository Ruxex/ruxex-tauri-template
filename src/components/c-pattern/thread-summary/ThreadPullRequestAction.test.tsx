// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ discover: vi.fn(), preparePullRequest: vi.fn(), createPullRequest: vi.fn() }));
const openBrowserWindow = vi.hoisted(() => vi.fn());
vi.mock("@/platform/github", () => ({ githubApi: api }));
vi.mock("@/platform/native", () => ({ openBrowserWindow }));
vi.mock("@/app-server/queries", () => ({ useAppServerStatus: () => ({ data: { homeDataDir: "/home/example" } }) }));

import { ThreadPullRequestAction } from "./ThreadPullRequestAction";

const target = { host: "github.com", owner: "example", repository: "project" };
const preparation = {
  branch: "feature",
  baseBranch: "main",
  aheadCommits: 2,
  commitSummaries: ["Add feature"],
  branchDiffSummary: "2 files changed",
  hasUncommittedChanges: false,
};
function renderAction() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ThreadPullRequestAction workspace="/workspace" threadId="thread-1" />
    </QueryClientProvider>,
  );
}

describe("ThreadPullRequestAction", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    api.discover.mockResolvedValue({ state: "connected", remotes: [{ name: "origin", targets: [target] }] });
    api.preparePullRequest.mockResolvedValue(preparation);
    api.createPullRequest.mockResolvedValue({ pullRequest: { url: "https://github.com/example/project/pull/1" } });
    openBrowserWindow.mockResolvedValue(undefined);
  });

  it("requires review and rejects invalid issue numbers before creating a pull request", async () => {
    renderAction();
    const button = await screen.findByRole("button", { name: "Prepare a pull request" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    const title = await screen.findByRole("textbox", { name: "PR title" });
    expect((title as HTMLInputElement).value).toBe("Add feature");
    const issues = screen.getByRole("textbox", { name: "Related Issue numbers" });
    fireEvent.change(issues, { target: { value: "1, invalid" } });
    expect((screen.getByRole("button", { name: "Push and create PR" }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.createPullRequest).not.toHaveBeenCalled();
    fireEvent.change(issues, { target: { value: "1, 15" } });
    fireEvent.click(screen.getByRole("button", { name: "Push and create PR" }));
    await waitFor(() =>
      expect(api.createPullRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace: "/workspace",
          remoteName: "origin",
          remoteTarget: target,
          relatedIssues: [1, 15],
          confirmed: true,
          thread: { appServerConnectionId: "local:/home/example", threadId: "thread-1" },
        }),
      ),
    );
    await waitFor(() => expect(openBrowserWindow).toHaveBeenCalledWith("https://github.com/example/project/pull/1"));
  });

  it("blocks creation when there are uncommitted changes", async () => {
    api.preparePullRequest.mockResolvedValue({ ...preparation, hasUncommittedChanges: true });
    renderAction();
    const button = await screen.findByRole("button", { name: "Prepare a pull request" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Push and create PR" }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.createPullRequest).not.toHaveBeenCalled();
  });
});
