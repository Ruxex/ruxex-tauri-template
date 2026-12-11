import { DocumentMagnifyingGlassIcon, FolderOpenIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { ArrowsRightLeftIcon, CommandLineIcon, PlusIcon } from "@heroicons/react/20/solid";

import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePanelRef } from "react-resizable-panels";
import { Outlet, useLocation, useParams } from "react-router-dom";
import type { AppOutletContext } from "@/app/app-outlet-context";
import { i18n } from "@/app/i18n";
import { useThreadReadState } from "@/app/thread-read-state";
import { useUiPreferences } from "@/app/ui-preferences";
import { useProject, useThread } from "@/app-server/hooks";
import { isDesktopRuntime } from "@/app-server/runtime";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/a-element/layout/resizable";
import { handleTabListKeyDown } from "@/components/b-control/common/tab-keyboard";
import { GitDiffReviewPane, type GitDiffReviewTarget } from "@/components/c-pattern/git-diff/GitDiffReviewPane";
import { type SidebarPanel, sidebarPanelForPath } from "@/components/c-pattern/sidebar/navigation";
import { ProjectSidebar } from "@/components/c-pattern/sidebar/ProjectSidebar";
import { TerminalPane } from "@/components/c-pattern/terminal/TerminalPane";
import { SubagentConversationPane } from "@/components/c-pattern/thread-summary/SubagentConversationPane";
import { WorkspaceExplorerPane } from "@/components/c-pattern/workspace-explorer/WorkspaceExplorerPane";
import { openWorkspaceFolder, readWorkspaceExplorerDirectory, readWorkspaceExplorerFile } from "@/platform/native";
import {
  closeManagedTerminalSession,
  DEFAULT_TERMINAL_SESSION_TIMEOUT,
  readTerminalSessionTimeout,
  setTerminalSessionIdleTimeout,
  terminalSessionTimeoutMs,
} from "@/platform/terminal";
import { BrowserNavigationBar } from "../../c-pattern/layout/BrowserNavigationBar";

const MAX_RIGHT_PANE_WIDTH = 1536;
const LEFT_PANE_COLLAPSED_SIZE = 56;
type PanelResizeHandler = NonNullable<ComponentProps<typeof ResizablePanel>["onResize"]>;

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isTextEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const editor = target.closest<HTMLElement>("textarea, input, [contenteditable]");
  if (!editor) return false;
  if (editor instanceof HTMLTextAreaElement || editor.isContentEditable) return true;
  const contentEditable = editor.getAttribute("contenteditable");
  if (contentEditable !== null) {
    return ["", "true", "plaintext-only"].includes(contentEditable.toLowerCase());
  }
  return editor instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(editor.type);
}

type RightPaneTab =
  | {
      id: string;
      kind: "new-tab";
      ownerThreadId: string;
    }
  | {
      id: string;
      kind: "git-diff";
      ownerThreadId: string;
      target: GitDiffReviewTarget;
    }
  | {
      id: string;
      kind: "terminal";
      cwd: string | null;
    }
  | {
      id: string;
      kind: "subagent-chat";
      ownerThreadId: string;
      threadId: string;
      label: string;
    }
  | {
      id: string;
      kind: "workspace-explorer";
      ownerThreadId: string;
      workspace: string;
    };

function gitDiffTabId(target: GitDiffReviewTarget) {
  return `git-diff:${encodeURIComponent(target.threadId)}:${encodeURIComponent(target.workspace)}`;
}

function gitDiffTabLabel(target: GitDiffReviewTarget) {
  const workspaceName = target.workspace.split(/[\\/]/).filter(Boolean).at(-1) || target.workspace;
  return i18n.t("navigation:gitDiffTab", { workspace: workspaceName });
}

function terminalTabLabel(cwd: string | null) {
  const workingDirectory = cwd?.split(/[\\/]/).filter(Boolean).at(-1) || i18n.t("navigation:home");
  return i18n.t("navigation:terminalTab", { directory: workingDirectory });
}

function explorerTabId(threadId: string, workspace: string) {
  return `workspace-explorer:${encodeURIComponent(threadId)}:${encodeURIComponent(workspace)}`;
}

function explorerTabLabel(workspace: string) {
  const directory = workspace.split(/[\\/]/).filter(Boolean).at(-1) || workspace;
  return i18n.t("navigation:workspaceExplorerTab", { directory });
}

type AppLayoutProps = {
  renderGitDiffPane?: (target: GitDiffReviewTarget) => ReactNode;
  renderTerminalPane?: (tab: { id: string; cwd: string | null }) => ReactNode;
  renderSubagentPane?: (tab: { threadId: string }) => ReactNode;
  renderWorkspaceExplorerPane?: (tab: { workspace: string }) => ReactNode;
};

export function AppLayout({
  renderGitDiffPane = (target) => <GitDiffReviewPane isOpen target={target} />,
  renderTerminalPane = (tab) => <TerminalPane tabId={tab.id} cwd={tab.cwd} />,
  renderSubagentPane = (tab) => <SubagentConversationPane threadId={tab.threadId} />,
  renderWorkspaceExplorerPane = (tab) => (
    <WorkspaceExplorerPane
      workspace={tab.workspace}
      readDirectory={readWorkspaceExplorerDirectory}
      readFile={readWorkspaceExplorerFile}
    />
  ),
}: AppLayoutProps = {}) {
  const { t } = useTranslation("navigation");
  const location = useLocation();
  const { projectId, threadId } = useParams<{
    projectId?: string;
    threadId?: string;
  }>();
  const isChatRoute = location.pathname.startsWith("/chat/");
  const thread = useThread(threadId ?? "");
  const threadProjectId = isChatRoute ? thread.data?.thread.projectId : null;
  const project = useProject(projectId ?? threadProjectId ?? "");
  const activeWorkspace = thread.data?.thread.cwd ?? project.data?.project.roots?.[0]?.path ?? null;
  const { markThreadRead } = useThreadReadState();
  const { preferences, update } = useUiPreferences();
  const routePanel = sidebarPanelForPath(location.pathname);
  const hidesContextPanel = routePanel === "projects" || routePanel === "account";
  const chatTitle = thread.data?.thread.name || thread.data?.thread.preview || t("navigation:conversation");
  const [activePanel, setActivePanel] = useState<SidebarPanel>(routePanel);
  const [rightPaneOpen, setRightPaneOpen] = useState(false);
  const [chatTabsByThread, setChatTabsByThread] = useState<Record<string, RightPaneTab[]>>({});
  const [terminalTabs, setTerminalTabs] = useState<RightPaneTab[]>([]);
  const [activeChatTabIds, setActiveChatTabIds] = useState<Record<string, string>>({});
  const [activeTerminalTabId, setActiveTerminalTabId] = useState<string | null>(null);
  const [terminalSessionTimeout, setTerminalSessionTimeout] = useState(DEFAULT_TERMINAL_SESSION_TIMEOUT);
  const chatScopeId = isChatRoute ? (threadId ?? "new-chat") : "non-chat";
  const chatTabs = chatTabsByThread[chatScopeId] ?? [];
  const rightPaneTabs = [...chatTabs, ...terminalTabs];
  const activeRightPaneTabId =
    (activeTerminalTabId && terminalTabs.some((tab) => tab.id === activeTerminalTabId) ? activeTerminalTabId : null) ??
    activeChatTabIds[chatScopeId] ??
    rightPaneTabs[0]?.id ??
    null;
  const leftPaneRef = usePanelRef();
  const rightPaneRef = usePanelRef();
  const previousRoutePanel = useRef<SidebarPanel | null>(null);
  const visibleTabsRef = useRef(rightPaneTabs);
  visibleTabsRef.current = rightPaneTabs;
  const handleLeftPaneResize = useCallback<PanelResizeHandler>(
    (size, _id, previousSize) => {
      if (previousSize === undefined) return;

      const collapsed = size.inPixels <= LEFT_PANE_COLLAPSED_SIZE;
      if (collapsed !== preferences.sidebarCollapsed) {
        update({ sidebarCollapsed: collapsed });
      }
    },
    [preferences.sidebarCollapsed, update],
  );
  const handleRightPaneResize = useCallback<PanelResizeHandler>((size, _id, previousSize) => {
    if (previousSize === undefined) return;

    const open = size.inPixels > 0;
    setRightPaneOpen((current) => (current === open ? current : open));
  }, []);
  const openNewRightPaneTab = useCallback(() => {
    const ownerThreadId = chatScopeId;
    const id = `new-tab:${crypto.randomUUID()}`;
    setChatTabsByThread((tabsByThread) => ({
      ...tabsByThread,
      [ownerThreadId]: [...(tabsByThread[ownerThreadId] ?? []), { id, kind: "new-tab", ownerThreadId }],
    }));
    setActiveChatTabIds((active) => ({ ...active, [ownerThreadId]: id }));
    setActiveTerminalTabId(null);
    if (!rightPaneOpen) rightPaneRef.current?.resize("40%");
    setRightPaneOpen(true);
  }, [chatScopeId, rightPaneOpen, rightPaneRef]);
  const toggleRightPane = useCallback(() => {
    if (rightPaneOpen) {
      setRightPaneOpen(false);
      return;
    }
    if (rightPaneTabs.length === 0) {
      openNewRightPaneTab();
      return;
    }
    setRightPaneOpen(true);
  }, [openNewRightPaneTab, rightPaneOpen, rightPaneTabs.length]);
  const openThreadDiff = useCallback(
    (target: GitDiffReviewTarget) => {
      const id = gitDiffTabId(target);
      const ownerThreadId = chatScopeId;
      setChatTabsByThread((tabsByThread) => {
        const tabs = tabsByThread[ownerThreadId] ?? [];
        const existingIndex = tabs.findIndex((tab) => tab.id === id);
        if (existingIndex >= 0) {
          const existing = tabs[existingIndex];
          if (existing.kind === "git-diff" && existing.target.selectedPath === target.selectedPath) {
            return tabsByThread;
          }
          const updated = [...tabs];
          updated[existingIndex] = { ...existing, kind: "git-diff", ownerThreadId, target };
          return { ...tabsByThread, [ownerThreadId]: updated };
        }
        return {
          ...tabsByThread,
          [ownerThreadId]: [...tabs, { id, kind: "git-diff", ownerThreadId, target }],
        };
      });
      setActiveChatTabIds((active) => ({
        ...active,
        [ownerThreadId]: id,
      }));
      setActiveTerminalTabId(null);
      if (!rightPaneOpen) rightPaneRef.current?.resize("40%");
      setRightPaneOpen(true);
    },
    [chatScopeId, rightPaneOpen, rightPaneRef],
  );

  const openThreadTerminal = useCallback(
    ({ cwd }: { threadId: string; cwd: string | null }) => {
      const id = `terminal-tab-${crypto.randomUUID()}`;
      setTerminalTabs((tabs) => [...tabs, { id, kind: "terminal", cwd }]);
      setActiveTerminalTabId(id);
      if (!rightPaneOpen) rightPaneRef.current?.resize("40%");
      setRightPaneOpen(true);
    },
    [rightPaneOpen, rightPaneRef],
  );

  const openThreadExplorer = useCallback(
    ({ threadId: ownerThreadId, workspace }: { threadId: string; workspace: string }) => {
      const id = explorerTabId(ownerThreadId, workspace);
      setChatTabsByThread((tabsByThread) => {
        const tabs = tabsByThread[ownerThreadId] ?? [];
        return tabs.some((tab) => tab.id === id)
          ? tabsByThread
          : {
              ...tabsByThread,
              [ownerThreadId]: [...tabs, { id, kind: "workspace-explorer", ownerThreadId, workspace }],
            };
      });
      setActiveChatTabIds((active) => ({ ...active, [ownerThreadId]: id }));
      setActiveTerminalTabId(null);
      if (!rightPaneOpen) rightPaneRef.current?.resize("40%");
      setRightPaneOpen(true);
    },
    [rightPaneOpen, rightPaneRef],
  );

  const openSubagentChat = useCallback(
    ({ threadId: subagentThreadId, label }: { threadId: string; label: string }) => {
      if (!isChatRoute || !threadId) return;
      const ownerThreadId = chatScopeId;
      const id = `subagent-chat:${encodeURIComponent(subagentThreadId)}`;
      setChatTabsByThread((tabsByThread) => {
        const tabs = tabsByThread[ownerThreadId] ?? [];
        return tabs.some((tab) => tab.id === id)
          ? tabsByThread
          : {
              ...tabsByThread,
              [ownerThreadId]: [
                ...tabs,
                {
                  id,
                  kind: "subagent-chat",
                  ownerThreadId,
                  threadId: subagentThreadId,
                  label,
                },
              ],
            };
      });
      setActiveChatTabIds((active) => ({ ...active, [ownerThreadId]: id }));
      setActiveTerminalTabId(null);
      if (!rightPaneOpen) rightPaneRef.current?.resize("40%");
      setRightPaneOpen(true);
    },
    [chatScopeId, isChatRoute, rightPaneOpen, rightPaneRef, threadId],
  );

  const closeRightPaneTab = useCallback(
    (tabId: string) => {
      const tabIndex = visibleTabsRef.current.findIndex((tab) => tab.id === tabId);
      if (tabIndex === -1) return;
      if (visibleTabsRef.current.length === 1) setRightPaneOpen(false);

      const tab = visibleTabsRef.current[tabIndex];
      if (tab.kind === "terminal") {
        setTerminalTabs((tabs) => tabs.filter((item) => item.id !== tabId));
        void closeManagedTerminalSession(tabId);
        if (activeTerminalTabId === tabId) setActiveTerminalTabId(null);
      } else {
        const ownerTabs = chatTabsByThread[tab.ownerThreadId] ?? [];
        const ownerTabIndex = ownerTabs.findIndex((item) => item.id === tabId);
        const remainingOwnerTabs = ownerTabs.filter((item) => item.id !== tabId);
        setChatTabsByThread((tabsByThread) => {
          const tabs = tabsByThread[tab.ownerThreadId] ?? [];
          return {
            ...tabsByThread,
            [tab.ownerThreadId]: tabs.filter((item) => item.id !== tabId),
          };
        });
        if (activeChatTabIds[tab.ownerThreadId] === tabId) {
          setActiveChatTabIds((active) => {
            const next = { ...active };
            const nextTab = remainingOwnerTabs[Math.max(0, ownerTabIndex - 1)]?.id ?? remainingOwnerTabs[0]?.id;
            if (nextTab) next[tab.ownerThreadId] = nextTab;
            else delete next[tab.ownerThreadId];
            return next;
          });
        }
      }
    },
    [activeChatTabIds, activeTerminalTabId, chatTabsByThread],
  );

  useEffect(() => {
    setTerminalSessionIdleTimeout(terminalSessionTimeoutMs(terminalSessionTimeout));
  }, [terminalSessionTimeout]);

  useEffect(() => {
    if (!isDesktopRuntime) return;

    let active = true;
    void readTerminalSessionTimeout()
      .then((timeout) => {
        if (active) setTerminalSessionTimeout(timeout);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const loadedThread = thread.data?.thread;
    if (
      !isChatRoute ||
      !threadId ||
      !loadedThread ||
      loadedThread.id !== threadId ||
      !Number.isFinite(loadedThread.updatedAt)
    ) {
      return;
    }
    markThreadRead(threadId, loadedThread.updatedAt);
  }, [isChatRoute, markThreadRead, thread.data?.thread, threadId]);

  useEffect(() => {
    setActivePanel(routePanel);
  }, [routePanel]);

  useEffect(() => {
    if (rightPaneOpen && rightPaneTabs.length === 0) {
      setRightPaneOpen(false);
    }
  }, [rightPaneOpen, rightPaneTabs.length]);

  useEffect(() => {
    function preventBackspaceNavigation(event: KeyboardEvent) {
      if (event.key === "Backspace" && !isTextEditingTarget(event.target)) {
        event.preventDefault();
      }
    }

    window.addEventListener("keydown", preventBackspaceNavigation, true);
    return () => window.removeEventListener("keydown", preventBackspaceNavigation, true);
  }, []);

  useEffect(() => {
    const enteredProjects = routePanel === "projects" && previousRoutePanel.current !== "projects";
    const enteredAccount = routePanel === "account" && previousRoutePanel.current !== "account";
    previousRoutePanel.current = routePanel;
    if ((enteredProjects || enteredAccount) && !preferences.sidebarCollapsed) {
      update({ sidebarCollapsed: true });
    }
  }, [preferences.sidebarCollapsed, routePanel, update]);

  useEffect(() => {
    if (preferences.sidebarCollapsed) return;

    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;
      const isInsideDialog =
        target instanceof Element && Boolean(target.closest("dialog[open], [role='dialog'][aria-modal='true']"));
      if (event.key === "Escape" && !event.defaultPrevented && !isInsideDialog) {
        update({ sidebarCollapsed: true });
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [preferences.sidebarCollapsed, update]);

  useEffect(() => {
    if (preferences.sidebarCollapsed) {
      leftPaneRef.current?.collapse();
    } else {
      leftPaneRef.current?.expand();
    }
  }, [leftPaneRef, preferences.sidebarCollapsed]);

  useEffect(() => {
    if (rightPaneOpen) {
      rightPaneRef.current?.expand();
    } else {
      rightPaneRef.current?.collapse();
    }
  }, [rightPaneOpen, rightPaneRef]);

  function handlePanelChange(panel: SidebarPanel) {
    if (panel === "projects") {
      setActivePanel(panel);
      if (!preferences.sidebarCollapsed) {
        update({ sidebarCollapsed: true });
      }
      return;
    }

    if (panel === activePanel && !preferences.sidebarCollapsed) {
      update({ sidebarCollapsed: true });
      return;
    }
    setActivePanel(panel);
    update({ sidebarCollapsed: false });
  }

  const newTabPanel = (
    <div className="mx-auto grid w-full max-w-sm gap-3 pt-4">
      <button
        className="btn btn-ghost h-auto min-h-16 justify-start gap-3 border border-base-300 px-4 py-3 text-left"
        onClick={() =>
          openThreadTerminal({
            threadId: thread.data?.thread.id ?? threadId ?? "right-pane",
            cwd: activeWorkspace,
          })
        }
        type="button"
      >
        <CommandLineIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span>{t("navigation:terminal")}</span>
      </button>
      <button
        className="btn btn-ghost h-auto min-h-16 justify-start gap-3 border border-base-300 px-4 py-3 text-left"
        disabled={!isChatRoute || !activeWorkspace}
        onClick={() => {
          if (!isChatRoute || !activeWorkspace) return;
          openThreadExplorer({
            threadId: thread.data?.thread.id ?? threadId ?? "right-pane",
            workspace: activeWorkspace,
          });
        }}
        type="button"
      >
        <DocumentMagnifyingGlassIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span>{t("navigation:workspaceExplorer")}</span>
      </button>
      <button
        className="btn btn-ghost h-auto min-h-16 justify-start gap-3 border border-base-300 px-4 py-3 text-left"
        disabled={!activeWorkspace}
        onClick={() => {
          if (!activeWorkspace) return;
          openThreadDiff({
            threadId: thread.data?.thread.id ?? threadId ?? projectId ?? "workspace",
            workspace: activeWorkspace,
          });
        }}
        type="button"
      >
        <ArrowsRightLeftIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span>{t("navigation:diff")}</span>
      </button>
      <button
        className="btn btn-ghost h-auto min-h-16 justify-start gap-3 border border-base-300 px-4 py-3 text-left"
        disabled={!isChatRoute || !activeWorkspace}
        onClick={() => {
          if (!isChatRoute || !activeWorkspace) return;
          void openWorkspaceFolder(activeWorkspace).catch((error) => {
            console.error("Unable to open workspace in file manager.", error);
          });
        }}
        type="button"
      >
        <FolderOpenIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span>{t("conversation:openFolder")}</span>
      </button>
      {!activeWorkspace && (
        <p className="px-1 text-xs text-base-content/60">{t("navigation:diffRequiresWorkspace")}</p>
      )}
    </div>
  );

  return (
    <main className="workbench fixed inset-0 flex h-dvh flex-col overflow-hidden bg-base-200 text-base-content">
      <BrowserNavigationBar
        chatProjectId={threadProjectId ?? undefined}
        chatTitle={chatTitle}
        onToggleSidebar={
          hidesContextPanel ? undefined : () => update({ sidebarCollapsed: !preferences.sidebarCollapsed })
        }
        onToggleRightPane={toggleRightPane}
        projectTitle={project.data?.project.name}
        rightPaneOpen={rightPaneOpen}
        sidebarOpen={!preferences.sidebarCollapsed}
      />
      <ResizablePanelGroup className="flex min-h-0 flex-1" data-testid="pane-resizable-group" orientation="horizontal">
        <ResizablePanel
          className="min-w-0"
          collapsedSize={LEFT_PANE_COLLAPSED_SIZE}
          collapsible
          defaultSize={320}
          groupResizeBehavior="preserve-pixel-size"
          id="left-sidebar"
          maxSize={480}
          minSize={240}
          onResize={handleLeftPaneResize}
          panelRef={leftPaneRef}
        >
          <ProjectSidebar
            activePanel={activePanel}
            collapsed={preferences.sidebarCollapsed}
            selectedThreadId={threadId}
            showContextPanel={!hidesContextPanel}
            onPanelChange={handlePanelChange}
            onToggle={() => update({ sidebarCollapsed: !preferences.sidebarCollapsed })}
          />
        </ResizablePanel>
        <ResizableHandle aria-label={t("navigation:resizeLeftPane")} withHandle />
        <ResizablePanel className="min-w-0" id="main-content">
          <div
            className="workbench-content relative isolate flex min-w-0 min-h-0 h-full flex-1 flex-col @container/chat"
            data-testid="chat-content-container"
          >
            <section
              className={`workbench-main relative isolate min-h-0 w-full flex-1 ${
                isChatRoute ? "overflow-y-auto p-0" : "overflow-y-auto p-4 sm:p-6"
              }`}
              data-conversation-scroll={isChatRoute ? "true" : undefined}
            >
              <Outlet
                context={
                  {
                    openThreadDiff,
                    openThreadTerminal,
                    openThreadExplorer,
                    openSubagentChat,
                  } satisfies AppOutletContext
                }
              />
            </section>
          </div>
        </ResizablePanel>
        <ResizableHandle
          aria-label={t("navigation:resizeRightPane")}
          hidden={!rightPaneOpen}
          data-testid="right-pane-resize-handle"
          withHandle
        />
        <ResizablePanel
          className="min-w-0"
          collapsedSize={0}
          collapsible
          data-max-size={MAX_RIGHT_PANE_WIDTH}
          data-pane-open={rightPaneOpen}
          data-testid="right-pane-panel"
          defaultSize={320}
          groupResizeBehavior="preserve-pixel-size"
          id="right-pane"
          maxSize={MAX_RIGHT_PANE_WIDTH}
          minSize={240}
          onResize={handleRightPaneResize}
          panelRef={rightPaneRef}
        >
          <aside
            aria-label={t("navigation:rightPane")}
            className="h-full overflow-hidden border-l border-base-300 bg-base-100 transition-[width] duration-200 ease-out"
            data-testid="right-pane"
          >
            {rightPaneOpen && (
              <div className="flex h-full min-h-0 flex-col">
                <div className="flex shrink-0 items-end gap-1 border-b border-base-300 px-2 pt-2">
                  <div
                    aria-label={t("navigation:rightPaneTabs")}
                    className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto"
                    onKeyDown={handleTabListKeyDown}
                    role="tablist"
                  >
                    {rightPaneTabs.map((tab) => {
                      const label =
                        tab.kind === "new-tab"
                          ? t("navigation:newTab")
                          : tab.kind === "git-diff"
                            ? gitDiffTabLabel(tab.target)
                            : tab.kind === "terminal"
                              ? terminalTabLabel(tab.cwd)
                              : tab.kind === "workspace-explorer"
                                ? explorerTabLabel(tab.workspace)
                                : tab.label;
                      const selected = tab.id === activeRightPaneTabId;
                      return (
                        <div
                          className={`flex shrink-0 items-center rounded-t-lg border border-b-0 border-base-300 ${
                            selected
                              ? "bg-base-100 text-base-content"
                              : "bg-base-200 text-base-content/70 hover:text-base-content"
                          }`}
                          key={tab.id}
                          role="presentation"
                        >
                          <button
                            aria-controls={`right-pane-content-${tab.id}`}
                            aria-selected={selected}
                            className="max-w-52 truncate px-3 py-2 text-xs"
                            id={`right-pane-tab-${tab.id}`}
                            onClick={() => {
                              if (tab.kind === "terminal") {
                                setActiveTerminalTabId(tab.id);
                              } else {
                                setActiveTerminalTabId(null);
                                setActiveChatTabIds((active) => ({
                                  ...active,
                                  [tab.ownerThreadId]: tab.id,
                                }));
                              }
                            }}
                            role="tab"
                            tabIndex={selected ? 0 : -1}
                            type="button"
                          >
                            {label}
                          </button>
                          <button
                            aria-label={t("navigation:closeTab", { label })}
                            className="mr-1 rounded p-1 text-base-content/50 hover:bg-base-300 hover:text-base-content"
                            onClick={() => closeRightPaneTab(tab.id)}
                            type="button"
                          >
                            <XMarkIcon aria-hidden="true" className="size-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <button
                    aria-label={t("navigation:newTab")}
                    className="mb-1 flex size-6 shrink-0 items-center justify-center rounded text-base-content/60 hover:bg-base-200 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    onClick={openNewRightPaneTab}
                    title={t("navigation:newTab")}
                    type="button"
                  >
                    <PlusIcon aria-hidden="true" className="size-4" />
                  </button>
                </div>
                {rightPaneTabs.map((tab) => {
                  const selected = tab.id === activeRightPaneTabId;
                  return (
                    <div
                      aria-labelledby={`right-pane-tab-${tab.id}`}
                      className="min-h-0 flex-1 overflow-hidden"
                      hidden={!selected}
                      id={`right-pane-content-${tab.id}`}
                      key={tab.id}
                      role="tabpanel"
                    >
                      {selected && tab.kind === "new-tab" && (
                        <div className="h-full overflow-y-auto p-5">{newTabPanel}</div>
                      )}
                      {selected && tab.kind === "git-diff" && renderGitDiffPane(tab.target)}
                      {selected && tab.kind === "terminal" && renderTerminalPane(tab)}
                      {selected && tab.kind === "subagent-chat" && renderSubagentPane(tab)}
                      {selected &&
                        tab.kind === "workspace-explorer" &&
                        renderWorkspaceExplorerPane({ workspace: tab.workspace })}
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        </ResizablePanel>
      </ResizablePanelGroup>
    </main>
  );
}
