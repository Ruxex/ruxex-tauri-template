// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const chooseChatAttachmentPaths = vi.hoisted(() => vi.fn());
const storeChatAttachment = vi.hoisted(() => vi.fn());
const createThreadMutation = vi.hoisted(() => vi.fn());
const createChatWorkspace = vi.hoisted(() => vi.fn());
const sendMessageMutation = vi.hoisted(() => vi.fn());
const setGoalMutation = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
const useProject = vi.hoisted(() => vi.fn());
const useFileMentionSearch = vi.hoisted(() => vi.fn());

vi.mock("react-router-dom", () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => navigate,
  Link: ({ children, to, className }: React.PropsWithChildren<{ to: string; className?: string }>) => (
    <a className={className} href={to}>
      {children}
    </a>
  ),
}));

vi.mock("@/platform/chat-workspace", () => ({ createChatWorkspace }));
vi.mock("@/platform/chat-attachments", () => ({ chooseChatAttachmentPaths, storeChatAttachment }));

vi.mock("@/app/goblin-mode", () => ({
  useGoblinSettings: () => ({
    enabled: false,
    isLoading: false,
    isUpdating: false,
    error: null,
    setEnabled: vi.fn(),
  }),
}));

vi.mock("@/app/branding-context", () => ({
  useBranding: () => ({ assistantName: "Example Assistant" }),
}));

vi.mock("@/app-server/hooks", () => ({
  useAppServerConnected: () => true,
  useAccount: () => ({ data: { authStatus: "authenticated" } }),
  useCollaborationModes: () => ({ data: { data: [] } }),
  useCreateThread: () => ({
    error: null,
    isPending: false,
    mutateAsync: createThreadMutation,
  }),
  useModelList: () => ({ data: { data: [] } }),
  useProject,
  useAllProjectList: () => ({
    data: { data: [{ id: "late-project", name: "Late project" }] },
    isLoading: false,
    isError: false,
  }),
  useProjectList: () => ({
    data: { data: [] },
    isLoading: false,
    isError: false,
  }),
  useSkillsList: () => ({
    data: { data: [] },
    isLoading: false,
    isError: false,
  }),
  useSendMessage: () => ({
    error: null,
    isPending: false,
    mutateAsync: sendMessageMutation,
  }),
  useSetThreadGoal: () => ({
    error: null,
    isPending: false,
    mutateAsync: setGoalMutation,
  }),
}));

vi.mock("@/components/c-pattern/conversation/useComposerSelection", () => ({
  useComposerSelection: () => ({
    effort: "",
    model: "",
    setEffort: vi.fn(),
    setModel: vi.fn(),
  }),
}));

vi.mock("@/components/c-pattern/conversation/useFileMentionSearch", () => ({ useFileMentionSearch }));

vi.mock("@/components/b-control/conversation/ComposerOptions", () => ({
  ComposerOptions: ({
    goalMode,
    onGoalModeChange,
    onAttach,
  }: {
    goalMode: boolean;
    onGoalModeChange: () => void;
    onAttach: () => void;
  }) => (
    <>
      <button aria-label="Attach file" onClick={onAttach} type="button">
        Attach file
      </button>
      <button aria-label="Goal mode" onClick={onGoalModeChange} type="button">
        {goalMode ? "Goal mode active" : "Goal mode"}
      </button>
    </>
  ),
}));

vi.mock("@/components/b-control/conversation/PermissionMenu", () => ({ PermissionMenu: () => null }));

vi.mock("@/components/b-control/conversation/ComposerSettings", () => ({
  ComposerSettings: () => null,
}));

vi.mock("@/components/b-control/conversation/ComposerMessageInput", () => ({
  ComposerMessageInput: ({
    disabled,
    onChange,
    onEditorReady,
    onInputContext,
    onKeyDown,
    placeholder,
    value,
  }: {
    disabled: boolean;
    onChange: (value: string) => void;
    onEditorReady?: (element: HTMLElement) => void;
    onInputContext?: (
      input: {
        kind: "file";
        token: { query: string; from: number; to: number };
        insertMention: (path: string) => void;
      } | null,
    ) => void;
    onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
    placeholder: string;
    value: string;
  }) => (
    <textarea
      aria-label="Message"
      disabled={disabled}
      onChange={(event) => {
        const value = event.target.value;
        onChange(value);
        const match = /(?:^|\s)@([^\s]*)/.exec(value);
        const from = match ? match.index + match[0].indexOf("@") : 0;
        const token = match ? match[0].trimStart() : "";
        onInputContext?.(
          match
            ? {
                kind: "file",
                token: { query: match[1] ?? "", from, to: from + token.length },
                insertMention: (path) => {
                  onChange(`${value.slice(0, from)}@${path} ${value.slice(from + token.length)}`);
                  onInputContext?.(null);
                },
              }
            : null,
        );
      }}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      ref={(element) => {
        if (element) onEditorReady?.(element);
      }}
      value={value}
    />
  ),
}));

vi.mock("@/components/b-control/chats/ProjectSelector", () => ({
  ProjectSelector: ({
    projects,
    onChange,
  }: {
    projects: { id: string; name: string }[];
    onChange: (id: string) => void;
  }) => (
    <ul aria-label="Project selector options">
      {projects.map((project) => (
        <li key={project.name}>
          <button onClick={() => onChange(project.id)} type="button">
            {project.name}
          </button>
        </li>
      ))}
    </ul>
  ),
}));

describe("NewChatComposer", () => {
  afterEach(cleanup);

  beforeEach(() => {
    chooseChatAttachmentPaths.mockReset();
    storeChatAttachment.mockReset().mockResolvedValue(".ruxex/attachments/unique-notes.txt");
    createThreadMutation.mockReset();
    sendMessageMutation.mockReset();
    setGoalMutation.mockReset();
    navigate.mockReset();
    createThreadMutation.mockResolvedValue({ thread: { id: "thread-1" } });
    createChatWorkspace.mockReset().mockResolvedValue("/home/user/.ruxex/workspaces/chat-1");
    useProject.mockReset().mockReturnValue({
      data: { project: { roots: [] } },
      isLoading: false,
    });
    useFileMentionSearch.mockReset().mockReturnValue({ files: [], isLoading: false, error: null });
    sendMessageMutation.mockResolvedValue({});
    setGoalMutation.mockResolvedValue({});
  });

  it("uses injected actions for a browser-only new-chat example", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");
    const createWorkspace = vi.fn().mockResolvedValue("/demo");
    const start = vi.fn().mockResolvedValue({ thread: { id: "demo-thread" }, model: "demo", reasoningEffort: null });
    const send = vi.fn().mockResolvedValue(undefined);
    const noop = vi.fn().mockResolvedValue(undefined);
    render(
      <NewChatComposer
        actions={{
          createWorkspace,
          createThread: { mutateAsync: start, isPending: false, error: null },
          sendMessage: { mutateAsync: send, isPending: false, error: null },
          setGoal: { mutateAsync: noop, isPending: false, error: null },
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Test message" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(createWorkspace).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce();
    expect(createThreadMutation).not.toHaveBeenCalled();
    expect(sendMessageMutation).not.toHaveBeenCalled();
  });

  it("uses the new workspace CWD when attaching a file to a new chat", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/notes.txt"]);
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.click(screen.getByRole("button", { name: "Attach file" }));
    await screen.findByRole("group", { name: "Selected attachment: notes.txt" });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Review this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(sendMessageMutation).toHaveBeenCalled());
    expect(storeChatAttachment).toHaveBeenCalledWith("/home/user/.ruxex/workspaces/chat-1", "/tmp/notes.txt");
    expect(sendMessageMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          { type: "text", text: "Attached File: .ruxex/attachments/unique-notes.txt\nReview this", text_elements: [] },
        ],
      }),
    );
  });

  it("keeps attachments and explains why they cannot be used to set a new goal", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/notes.txt"]);
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.click(screen.getByRole("button", { name: "Attach file" }));
    await screen.findByRole("group", { name: "Selected attachment: notes.txt" });
    fireEvent.click(screen.getByRole("button", { name: "Goal mode" }));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Review this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Remove attachments to set a goal.")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Selected attachment: notes.txt" })).toBeTruthy();
    expect(createThreadMutation).not.toHaveBeenCalled();
    expect(setGoalMutation).not.toHaveBeenCalled();
    expect(storeChatAttachment).not.toHaveBeenCalled();
  });

  it("includes projects beyond the first API page in the project selector", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);

    expect(screen.getByRole("list", { name: "Project selector options" }).textContent).toContain("Late project");
  });

  it("submits only with Ctrl+Enter", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "Start a thread" } });

    fireEvent.keyDown(message, { key: "Enter" });
    fireEvent.keyDown(message, { key: "Enter", shiftKey: true });
    expect(createThreadMutation).not.toHaveBeenCalled();

    fireEvent.keyDown(message, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(createThreadMutation).toHaveBeenCalled());
    expect(sendMessageMutation).toHaveBeenCalled();
  });

  it("selects slash palette options with Enter", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "/goal" } });

    expect(message.getAttribute("role")).toBe("combobox");
    expect(message.getAttribute("aria-activedescendant")).toBe("slash-command-option-0");

    fireEvent.keyDown(message, { key: "Enter" });

    expect(screen.getByRole("status", { name: "Goal mode active" })).toBeTruthy();
  });

  it("dismisses and reopens slash suggestions with Escape and subsequent input", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "/goal" } });

    fireEvent.keyDown(message, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Slash commands" })).toBeNull();

    fireEvent.change(message, { target: { value: "/goal " } });
    expect(screen.getByRole("listbox", { name: "Slash commands" })).toBeTruthy();
  });

  it("starts a Projectless chat in its data-home workspace", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Start a chat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(createThreadMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          cwd: "/home/user/.ruxex/workspaces/chat-1",
        }),
      ),
    );
    expect(createChatWorkspace).toHaveBeenCalledOnce();
  });

  it("keeps the selected Project root as cwd without creating a workspace", async () => {
    useProject.mockReturnValue({
      data: { project: { roots: [{ path: "/workspace/project-alpha" }] } },
      isLoading: false,
    });
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer projectId="project-1" />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Work in this project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(createThreadMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          cwd: "/workspace/project-alpha",
          projectId: "project-1",
        }),
      ),
    );
    expect(createChatWorkspace).not.toHaveBeenCalled();
  });

  it("searches and inserts a file from the selected project's first root", async () => {
    useProject.mockReturnValue({
      data: { project: { roots: [{ path: "/workspace/project-alpha" }] } },
      isLoading: false,
    });
    useFileMentionSearch.mockReturnValue({
      files: [
        {
          root: "/workspace/project-alpha",
          path: "src/main.rs",
          match_type: "file",
          file_name: "main.rs",
          score: 100,
          indices: null,
        },
      ],
      isLoading: false,
      error: null,
    });
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer projectId="project-1" />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@" } });

    expect(screen.getByRole("status").textContent).toContain("File search");
    expect(screen.getByText("Type a file name to search")).toBeTruthy();
    expect(message.getAttribute("role")).not.toBe("combobox");
    expect(message.getAttribute("aria-activedescendant")).toBeNull();
    expect(useFileMentionSearch).toHaveBeenLastCalledWith("/workspace/project-alpha", "");

    fireEvent.change(message, { target: { value: "@src" } });

    expect(await screen.findByRole("listbox", { name: "Files" })).toBeTruthy();
    expect(useFileMentionSearch).toHaveBeenLastCalledWith("/workspace/project-alpha", "src");
    fireEvent.keyDown(message, { key: "Enter" });
    expect((message as HTMLTextAreaElement).value).toBe("@src/main.rs ");
  });

  it("switches file search to the newly selected project's root", async () => {
    useProject.mockImplementation((id: string) => ({
      data: { project: { roots: [{ path: `/workspace/${id}` }] } },
      isLoading: false,
    }));
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer projectId="project-1" />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@src" } });
    expect(useFileMentionSearch).toHaveBeenLastCalledWith("/workspace/project-1", "src");

    fireEvent.click(screen.getByRole("button", { name: "Late project" }));
    await waitFor(() => expect(useFileMentionSearch).toHaveBeenLastCalledWith("/workspace/late-project", "src"));
  });

  it("does not search files until a project is selected", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "@src" } });

    expect(screen.getByRole("status").textContent).toContain("Select a project to search its files");
    expect(useFileMentionSearch).toHaveBeenLastCalledWith(null, "src");
  });

  it("keeps a dismissed file-search panel closed for the same token", async () => {
    useProject.mockReturnValue({
      data: { project: { roots: [{ path: "/workspace/project-alpha" }] } },
      isLoading: false,
    });
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer projectId="project-1" />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@" } });
    expect(screen.getByRole("status").textContent).toContain("File search");

    fireEvent.keyDown(message, { key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.change(message, { target: { value: "@" } });
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.change(message, { target: { value: "plain text" } });
    fireEvent.change(message, { target: { value: "@" } });
    expect(screen.getByRole("status").textContent).toContain("File search");
  });

  it("does not show file-search guidance in goal mode", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.click(screen.getByRole("button", { name: "Goal mode" }));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "@" } });

    expect(screen.queryByText("File search")).toBeNull();
  });

  it("keeps slash suggestions as the only palette for a slash command containing a file token", async () => {
    useProject.mockReturnValue({
      data: { project: { roots: [{ path: "/workspace/project-alpha" }] } },
      isLoading: false,
    });
    useFileMentionSearch.mockReturnValue({
      files: [
        {
          root: "/workspace/project-alpha",
          path: "src/main.rs",
          match_type: "file",
          file_name: "main.rs",
          score: 100,
          indices: null,
        },
      ],
      isLoading: false,
      error: null,
    });
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer projectId="project-1" />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "/goal @src" } });

    expect(screen.getByRole("listbox", { name: "Slash commands" })).toBeTruthy();
    expect(screen.queryByRole("listbox", { name: "Files" })).toBeNull();
  });

  it("keeps sending available when new-chat file search fails", async () => {
    useProject.mockReturnValue({
      data: { project: { roots: [{ path: "/workspace/project-alpha" }] } },
      isLoading: false,
    });
    useFileMentionSearch.mockReturnValue({ files: [], isLoading: false, error: new Error("search failed") });
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer projectId="project-1" />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@src" } });
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.submit(message.closest("form") as HTMLFormElement);

    await waitFor(() => expect(createThreadMutation).toHaveBeenCalled());
  });

  it("shows workspace creation failures and does not start a thread", async () => {
    createChatWorkspace.mockRejectedValue(new Error("workspace unavailable"));
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Start a chat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent ?? "").toContain("workspace unavailable");
    expect(createThreadMutation).not.toHaveBeenCalled();
  });

  it("keeps the editable input after sending a rendered message", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "# Preview this" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(createThreadMutation).toHaveBeenCalled());
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("keeps Send as the goal-mode action and allows goal mode to be dismissed", async () => {
    const { NewChatComposer } = await import("./NewChatComposer");

    render(<NewChatComposer />);
    fireEvent.click(screen.getByRole("button", { name: "Goal mode" }));
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Keep the project healthy" },
    });

    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "Goal mode active" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Disable goal mode" }));

    expect(screen.queryByRole("status", { name: "Goal mode active" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });
});
