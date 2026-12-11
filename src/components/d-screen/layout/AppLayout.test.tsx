// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useOutletContext } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useUiPreferences = vi.hoisted(() => vi.fn());
const useThread = vi.hoisted(() => vi.fn());
const useProject = vi.hoisted(() => vi.fn());
const useThreadReadState = vi.hoisted(() => vi.fn());
const markThreadRead = vi.hoisted(() => vi.fn());
const projectSidebarProps = vi.hoisted(() => vi.fn());
const readTerminalSessionTimeout = vi.hoisted(() => vi.fn().mockResolvedValue("24h"));
const openWorkspaceFolder = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("@/app/ui-preferences", () => ({ useUiPreferences }));
vi.mock("@/app/thread-read-state", () => ({ useThreadReadState }));
vi.mock("@/app-server/hooks", () => ({ useProject, useThread }));
vi.mock("@/platform/terminal", () => ({
  DEFAULT_TERMINAL_SESSION_TIMEOUT: "24h",
  readTerminalSessionTimeout,
  setTerminalSessionIdleTimeout: vi.fn(),
  terminalSessionTimeoutMs: vi.fn(() => 86_400_000),
  closeManagedTerminalSession: vi.fn(),
}));
vi.mock("@/platform/native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/native")>()),
  openWorkspaceFolder,
}));
vi.mock("@/components/c-pattern/workspace-explorer/WorkspaceExplorerPane", () => ({
  WorkspaceExplorerPane: ({ workspace }: { workspace: string }) => (
    <div data-testid="workspace-explorer-pane">{workspace}</div>
  ),
}));
vi.mock("@/components/c-pattern/sidebar/ProjectSidebar", () => ({
  ProjectSidebar: (props: Record<string, unknown>) => {
    projectSidebarProps(props);
    return <aside data-testid="project-sidebar" />;
  },
}));
vi.mock("@/components/c-pattern/git-diff/GitDiffReviewPane", () => ({
  GitDiffReviewPane: ({ target }: { target: { threadId: string; workspace: string } }) => (
    <div data-testid="git-diff-target">
      {target.threadId}|{target.workspace}
    </div>
  ),
}));
vi.mock("@/components/c-pattern/terminal/TerminalPane", () => ({
  TerminalPane: ({ tabId, cwd }: { tabId: string; cwd: string | null }) => (
    <div data-testid="terminal-pane">
      {tabId}|{cwd ?? "home"}
    </div>
  ),
}));
vi.mock("@/components/c-pattern/thread-summary/SubagentConversationPane", () => ({
  SubagentConversationPane: ({ threadId }: { threadId: string }) => <div data-testid="subagent-pane">{threadId}</div>,
}));

import { AppOutletContextBridge } from "@/app/AppOutletContextBridge";
import type { AppOutletContext } from "@/app/app-outlet-context";
import { i18n } from "@/app/i18n";
import { AppLayout } from "./AppLayout";

function DiffActions() {
  const { openThreadDiff } = useOutletContext<AppOutletContext>();
  return (
    <div>
      <button onClick={() => openThreadDiff({ threadId: "thread-1", workspace: "/repo-one" })} type="button">
        Open first diff
      </button>
      <button onClick={() => openThreadDiff({ threadId: "thread-2", workspace: "/repo-two" })} type="button">
        Open second diff
      </button>
    </div>
  );
}

function ThreadSummaryActions() {
  const context = useOutletContext<AppOutletContext | undefined>();
  return (
    <div>
      <button
        disabled={!context}
        onClick={() => context?.openThreadTerminal({ threadId: "thread-1", cwd: "/repo" })}
        type="button"
      >
        Open thread terminal
      </button>
      <button
        disabled={!context}
        onClick={() => context?.openSubagentChat({ threadId: "subagent-1", label: "Subagent One" })}
        type="button"
      >
        Open subagent chat
      </button>
    </div>
  );
}

function renderWithDiffActions(initialEntry = "/") {
  useUiPreferences.mockReturnValue({
    preferences: { sidebarCollapsed: false },
    update: vi.fn(),
  });

  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/" element={<AppLayout />}>
          <Route index element={<DiffActions />} />
        </Route>
        <Route path="/chat/:threadId" element={<AppLayout />}>
          <Route index element={<DiffActions />} />
        </Route>
        <Route path="/projects/:projectId" element={<AppLayout />}>
          <Route index element={<DiffActions />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("AppLayout", () => {
  afterEach(cleanup);

  beforeEach(() => {
    useThread.mockReturnValue({ data: undefined });
    useProject.mockReturnValue({ data: undefined });
    useThreadReadState.mockReturnValue({ markThreadRead });
    markThreadRead.mockReset();
    projectSidebarProps.mockReset();
    readTerminalSessionTimeout.mockClear();
    openWorkspaceFolder.mockReset();
    openWorkspaceFolder.mockResolvedValue(undefined);
  });

  it("does not read native terminal settings in a browser runtime", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(readTerminalSessionTimeout).not.toHaveBeenCalled();
  });

  it("lets browser previews render terminal content without mounting the native terminal", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });
    const renderTerminalPane = vi.fn((tab: { id: string; cwd: string | null }) => (
      <div data-testid="catalog-terminal">{tab.cwd}</div>
    ));

    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<AppLayout renderTerminalPane={renderTerminalPane} />}>
            <Route index element={<ThreadSummaryActions />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open thread terminal" }));

    expect(screen.getByTestId("catalog-terminal").textContent).toBe("/repo");
    expect(renderTerminalPane).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/repo" }));
  });

  it("does not render the removed context drawer", () => {
    useUiPreferences.mockReturnValue({
      preferences: {
        sidebarCollapsed: false,
      },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    const main = screen.getByRole("main");
    const navigation = screen.getByRole("navigation", {
      name: "Browser navigation",
    });

    expect(navigation.parentElement).toBe(main);
    expect(screen.getByTestId("project-sidebar").parentElement).not.toBe(navigation.parentElement);
    expect(projectSidebarProps).toHaveBeenLastCalledWith(expect.objectContaining({ showContextPanel: true }));
    expect(screen.queryByTestId("context-drawer")).toBeNull();
  });

  it("closes the expanded sidebar with Escape", () => {
    const update = vi.fn();
    useUiPreferences.mockReturnValue({
      preferences: {
        sidebarCollapsed: false,
      },
      update,
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(update).toHaveBeenCalledWith({ sidebarCollapsed: true });
  });

  it("forwards thread actions through the pathless outlet", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            <Route element={<AppOutletContextBridge />}>
              <Route path="chat/:threadId" element={<ThreadSummaryActions />} />
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const terminalAction = screen.getByRole("button", { name: "Open thread terminal" });
    const subagentAction = screen.getByRole("button", { name: "Open subagent chat" });
    expect(terminalAction).toHaveProperty("disabled", false);
    expect(subagentAction).toHaveProperty("disabled", false);

    fireEvent.click(terminalAction);
    expect(screen.getByRole("tab", { name: "Terminal — repo" })).toBeTruthy();
    fireEvent.click(subagentAction);
    expect(screen.getByRole("tab", { name: "Subagent One" })).toBeTruthy();
  });

  it("prevents Backspace from navigating back outside an editor", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it("prevents Backspace when a child stops the key event from bubbling", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            <Route
              index
              element={
                <button type="button" onKeyDown={(event) => event.stopPropagation()}>
                  Stop key propagation
                </button>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const target = screen.getByRole("button", { name: "Stop key propagation" });
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" });
    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it.each(["textarea", "contenteditable"])("keeps Backspace editing available in a %s", (editor) => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });
    const content = editor === "textarea" ? <textarea aria-label="Editor" /> : <div contentEditable />;

    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            <Route index element={content} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const target =
      editor === "textarea" ? screen.getByLabelText("Editor") : document.querySelector("[contenteditable]");
    if (!target) throw new Error("Expected an editable target");
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" });
    target.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it("does not show the sidebar overlay on the project page", () => {
    useUiPreferences.mockReturnValue({
      preferences: {
        sidebarCollapsed: false,
      },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("button", { name: "Close sidebar overlay" })).toBeNull();
  });

  it.each(["/projects", "/projects/project-1"])("keeps the left rail without a context panel on %s", (pathname) => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={[pathname]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("project-sidebar")).toBeTruthy();
    expect(projectSidebarProps).toHaveBeenLastCalledWith(expect.objectContaining({ showContextPanel: false }));
    expect(screen.queryByRole("button", { name: "Close sidebar overlay" })).toBeNull();
    cleanup();
  });

  it("closes the sidebar and hides its context panel on the account page", () => {
    const update = vi.fn();
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update,
    });

    render(
      <MemoryRouter initialEntries={["/settings/account"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(projectSidebarProps).toHaveBeenLastCalledWith(expect.objectContaining({ showContextPanel: false }));
    expect(update).toHaveBeenCalledWith({ sidebarCollapsed: true });
  });

  it("uses the selected thread title in the shared navigation bar", () => {
    useThread.mockReturnValue({
      data: {
        thread: { name: "Command demo", preview: "fallback" },
      },
    });
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(screen.getByText("Command demo")).toBeTruthy();
  });

  it("uses the selected thread's project for its breadcrumbs", () => {
    useThread.mockReturnValue({
      data: {
        thread: {
          id: "thread-1",
          name: "Command demo",
          preview: "fallback",
          projectId: "project-1",
        },
      },
    });
    useProject.mockReturnValue({
      data: { project: { name: "Ruxex" } },
    });
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <Routes>
          <Route path="/chat/:threadId" element={<AppLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(useProject).toHaveBeenCalledWith("project-1");
    expect(screen.getByRole("link", { name: "Ruxex" }).getAttribute("href")).toBe("/projects/project-1");
  });

  it("marks the selected chat read at its current update position", () => {
    useThread.mockReturnValue({
      data: {
        thread: {
          id: "thread-1",
          name: "Command demo",
          preview: "fallback",
          updatedAt: 42,
        },
      },
    });
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <Routes>
          <Route path="/chat/:threadId" element={<AppLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(markThreadRead).toHaveBeenCalledWith("thread-1", 42);
  });

  it("does not mark a thread read outside a chat route", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(markThreadRead).not.toHaveBeenCalled();
  });

  it("uses the selected project name in the shared navigation bar", () => {
    useProject.mockReturnValue({
      data: { project: { name: "Ruxex" } },
    });
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/projects/project-1"]}>
        <Routes>
          <Route path="/projects/:projectId" element={<AppLayout />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(useProject).toHaveBeenCalledWith("project-1");
    expect(screen.getByText("Ruxex")).toBeTruthy();
  });

  it("keeps the chat chrome fixed while the three-column content section scrolls", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("chat-content-container").className).toContain("@container/chat");

    const main = screen.getByRole("main");
    const section = main.querySelector("section");
    const contentRow = main.children[1];

    expect(main.className).toContain("h-dvh");
    expect(main.className).toContain("overflow-hidden");
    expect(main.className).not.toContain("overflow-y-auto");
    expect(contentRow?.className).toContain("min-h-0");
    expect(section?.className).toContain("min-h-0");
    expect(section?.className).toContain("overflow-y-auto");
    expect(section?.className).not.toContain("max-w-[1440px]");
    expect(section?.className).toContain("p-0");
    expect(section?.getAttribute("data-chat-font-size")).toBeNull();
    expect(main.getAttribute("data-conversation-scroll")).toBeNull();
    expect(section?.getAttribute("data-conversation-scroll")).toBe("true");
  });

  it("opens a new tab when the right pane has no tabs", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    const group = screen.getByTestId("pane-resizable-group");
    expect(group.className).toContain("flex");
    const pane = screen.getByTestId("right-pane");
    expect(pane.className).toContain("transition");
    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));

    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("true");
    expect(screen.getByRole("separator", { name: "Resize right pane" })).toBeTruthy();
    expect(screen.getByTestId("right-pane-resize-handle").querySelector("div")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close New tab tab" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Terminal" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Workspace explorer" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Diff" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Open folder" }) as HTMLButtonElement).disabled).toBe(true);
    expect(pane.textContent).not.toBe("");
    expect(group.className).toContain("flex");
    expect(screen.getByRole("button", { name: "Close right pane" })).toBeTruthy();
  });

  it("configures the right pane max size at 1536 pixels", () => {
    useUiPreferences.mockReturnValue({
      preferences: { sidebarCollapsed: false },
      update: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));
    expect(screen.getByTestId("right-pane-panel").getAttribute("data-max-size")).toBe("1536");
  });

  it("opens a Git diff tab in the right pane", async () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));

    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("true");
    expect(screen.getByRole("tab", { name: "Git Diff — repo-one" })).toBeTruthy();
    expect(await screen.findByText("thread-1|/repo-one")).toBeTruthy();
  });

  it("reuses an existing tab for the same thread and workspace", () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Open second diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));

    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "Git Diff — repo-one" }).getAttribute("aria-selected")).toBe("true");
    expect(
      within(screen.getByRole("tabpanel", { name: "Git Diff — repo-one" })).getByTestId("git-diff-target").textContent,
    ).toBe("thread-1|/repo-one");
  });

  it("selects the remaining tab when the active tab closes", async () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Open second diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Git Diff — repo-two tab" }));

    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Git Diff — repo-one" }).getAttribute("aria-selected")).toBe("true");
    expect(
      within(screen.getByRole("tabpanel", { name: "Git Diff — repo-one" })).getByTestId("git-diff-target").textContent,
    ).toBe("thread-1|/repo-one");
    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("true");
  });

  it("keeps the active tab when an inactive tab closes", () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Open second diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Git Diff — repo-one tab" }));

    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Git Diff — repo-two" }).getAttribute("aria-selected")).toBe("true");
  });

  it("closes the pane when the last tab closes and creates a picker when reopened", () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Git Diff — repo-one tab" }));

    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));
    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("true");
    expect(screen.getByRole("tab", { name: "New tab" })).toBeTruthy();
  });

  it("opens a workspace explorer tab from a chat picker", () => {
    useThread.mockReturnValue({ data: { thread: { id: "thread-1", cwd: "/repo" } } });
    renderWithDiffActions("/chat/thread-1");

    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));
    expect((screen.getByRole("button", { name: "Workspace explorer" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Workspace explorer" }));

    expect(screen.getByRole("tab", { name: "Explorer — repo" })).toBeTruthy();
    expect(screen.getByTestId("workspace-explorer-pane").textContent).toBe("/repo");
  });

  it("opens the current chat workspace in the file manager", () => {
    useThread.mockReturnValue({ data: { thread: { id: "thread-1", cwd: "/repo" } } });
    renderWithDiffActions("/chat/thread-1");

    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));
    expect((screen.getByRole("button", { name: "Open folder" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));

    expect(openWorkspaceFolder).toHaveBeenCalledWith("/repo");
  });

  it("disables Explorer and Open folder outside chats even when a workspace exists", () => {
    useProject.mockReturnValue({ data: { project: { roots: [{ path: "/repo" }] } } });
    renderWithDiffActions("/projects/project-1");

    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));

    expect((screen.getByRole("button", { name: "Workspace explorer" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Open folder" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("opens a terminal from the empty new tab", () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));
    fireEvent.click(screen.getByRole("button", { name: "Terminal" }));

    expect(screen.getByRole("tab", { name: "Terminal — Home" })).toBeTruthy();
    expect(screen.getByTestId("terminal-pane").textContent).toContain("|home");
  });

  it("opens a diff for the current workspace from the empty new tab", () => {
    useThread.mockReturnValue({
      data: { thread: { id: "thread-1", cwd: "/workspace" } },
    });
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));
    fireEvent.click(screen.getByRole("button", { name: "Diff" }));

    expect(screen.getByRole("tab", { name: "Git Diff — workspace" })).toBeTruthy();
    expect(screen.getByTestId("git-diff-target").textContent).toBe("thread-1|/workspace");
  });

  it("preserves tabs when the right pane is hidden and reopened", () => {
    renderWithDiffActions();

    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Close right pane" }));
    fireEvent.click(screen.getByRole("button", { name: "Open right pane" }));

    expect(screen.getByRole("tab", { name: "Git Diff — repo-one" })).toBeTruthy();
    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("true");
  });
  it("updates pane tab and close labels live in Japanese while retaining workspace names", async () => {
    renderWithDiffActions();
    fireEvent.click(screen.getByRole("button", { name: "Open first diff" }));
    await act(() => i18n.changeLanguage("ja"));
    expect(screen.getByRole("tab", { name: "Git差分 — repo-one" })).toBeTruthy();
    expect(screen.getByRole("tablist", { name: "右ペインのタブ" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Git差分 — repo-oneタブを閉じる" }));
    expect(screen.getByTestId("right-pane-panel").getAttribute("data-pane-open")).toBe("false");
  });
});
