// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COMPOSER_SELECTION_KEY } from "./useComposerSelection";
import type { FuzzyFileSearchResult } from "@/protocol";

const chooseChatAttachmentPaths = vi.hoisted(() => vi.fn());
const useComposerFileDrop = vi.hoisted(() => vi.fn(() => false));
const storeChatAttachment = vi.hoisted(() => vi.fn());
const sendMutation = vi.hoisted(() => vi.fn());
const archiveMutation = vi.hoisted(() => vi.fn());
const compactMutation = vi.hoisted(() => vi.fn());
const steerMutation = vi.hoisted(() => vi.fn());
const queueMutation = vi.hoisted(() => vi.fn());
const interruptMutation = vi.hoisted(() => vi.fn());
const goalMutation = vi.hoisted(() => vi.fn());
const settingsMutation = vi.hoisted(() => vi.fn());
const useFileMentionSearch = vi.hoisted(() => vi.fn());
const useCollaborationModes = vi.hoisted(() => vi.fn());
const useSkillsList = vi.hoisted(() => vi.fn());
const getDesktopUiPolicy = vi.hoisted(() => vi.fn());
const filterHiddenSkills = vi.hoisted(() =>
  vi.fn((skills: { name: string }[], hiddenSkills: ReadonlySet<string>) =>
    skills.filter((skill) => !hiddenSkills.has(skill.name)),
  ),
);
const assistantBranding = vi.hoisted(() => ({
  appName: "Example App",
  assistantName: "Example Assistant",
  windowTitle: "Example App Desktop",
}));

vi.mock("@/platform/chat-attachments", () => ({ chooseChatAttachmentPaths, storeChatAttachment }));
vi.mock("@/components/b-control/conversation/useComposerFileDrop", () => ({ useComposerFileDrop }));

vi.mock("@/app/branding-context", () => ({
  useBranding: () => assistantBranding,
}));

vi.mock("@/app-server/hooks", () => ({
  useAccount: () => ({ data: { authStatus: "authenticated" } }),
  useModelList: () => ({
    data: {
      data: [
        {
          id: "model-1",
          model: "ruxex",
          displayName: "Ruxex",
          hidden: false,
          isDefault: true,
          supportedReasoningEfforts: [
            { reasoningEffort: "medium", description: "Balanced" },
            { reasoningEffort: "high", description: "Deep" },
          ],
        },
      ],
    },
  }),
  useSendMessage: () => ({
    mutateAsync: sendMutation,
    isPending: false,
    error: null,
  }),
  useArchiveThread: () => ({
    mutateAsync: archiveMutation,
    isPending: false,
    error: null,
  }),
  useCompactThread: () => ({
    mutateAsync: compactMutation,
    isPending: false,
    error: null,
  }),
  useSteerTurn: () => ({
    mutateAsync: steerMutation,
    isPending: false,
    error: null,
  }),
  useQueueMessage: () => ({
    mutateAsync: queueMutation,
    isPending: false,
    error: null,
  }),
  useInterruptTurn: () => ({
    mutateAsync: interruptMutation,
    isPending: false,
    error: null,
  }),
  useSetThreadGoal: () => ({
    mutateAsync: goalMutation,
    isPending: false,
    error: null,
  }),
  useUpdateThreadSettings: () => ({
    mutateAsync: settingsMutation,
    isPending: false,
    error: null,
  }),
  useCollaborationModes,
  useSkillsList,
}));

vi.mock("react-router-dom", () => ({
  Link: ({ children, to, className }: React.PropsWithChildren<{ to: string; className?: string }>) => (
    <a className={className} href={to}>
      {children}
    </a>
  ),
}));

vi.mock("@/platform/skill-policy", () => ({
  filterHiddenSkills,
  getDesktopUiPolicy,
}));

vi.mock("./useFileMentionSearch", () => ({ useFileMentionSearch }));

vi.mock("@/components/c-pattern/skills/SkillIcon", () => ({
  SkillIcon: ({ skill }: { skill: { name: string; interface?: { iconSmall?: string } | null } }) => (
    <span data-icon-path={skill.interface?.iconSmall ?? ""} data-testid={`skill-icon-${skill.name}`} />
  ),
}));

vi.mock("../../b-control/conversation/ComposerMessageInput", () => ({
  ComposerMessageInput: ({
    disabled,
    onChange,
    onEditorReady,
    onKeyDown,
    onInputContext,
    onSlashCommandContext,
    placeholder,
    value,
  }: {
    disabled: boolean;
    onChange: (value: string) => void;
    onEditorReady: (element: HTMLElement) => void;
    onInputContext?: (
      input:
        | { kind: "slash"; token: { query: string; from: number; to: number }; removeToken: () => void }
        | { kind: "file"; token: { query: string; from: number; to: number }; insertMention: (path: string) => void }
        | null,
    ) => void;
    onSlashCommandContext?: (
      input: { query: string; from: number; to: number } | null,
      removeToken: (() => void) | null,
    ) => void;
    onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
    placeholder: string;
    value: string;
  }) => (
    <textarea
      aria-label="Message"
      disabled={disabled}
      onChange={(event) => {
        const nextValue = event.target.value;
        onChange(nextValue);
        const match = /^\/([^\s]*)/.exec(nextValue);
        const fileMention = /^@([^\s]*)/.exec(nextValue);
        if (onInputContext && match) {
          onInputContext?.({
            kind: "slash",
            token: { query: match[1] ?? "", from: 0, to: match[0].length },
            removeToken: () => {
              onChange(nextValue.slice(match[0].length).trimStart());
              onInputContext?.(null);
            },
          });
        } else if (onInputContext && fileMention) {
          onInputContext?.({
            kind: "file",
            token: { query: fileMention[1] ?? "", from: 0, to: fileMention[0].length },
            insertMention: (path) => {
              onChange(`@${path} `);
              onInputContext?.(null);
            },
          });
        } else if (onInputContext) {
          onInputContext?.(null);
        } else {
          onSlashCommandContext?.(
            match ? { query: match[1] ?? "", from: 0, to: match[0].length } : null,
            match
              ? () => {
                  onChange(nextValue.slice(match[0].length).trimStart());
                  onSlashCommandContext?.(null, null);
                }
              : null,
          );
        }
      }}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      ref={(element) => {
        if (element) onEditorReady(element);
      }}
      value={value}
    />
  ),
}));

describe("Composer", () => {
  afterEach(cleanup);

  beforeEach(() => {
    useComposerFileDrop.mockReset().mockReturnValue(false);
    localStorage.removeItem(COMPOSER_SELECTION_KEY);
    chooseChatAttachmentPaths.mockReset();
    storeChatAttachment.mockReset();
    sendMutation.mockReset();
    archiveMutation.mockReset();
    compactMutation.mockReset();
    steerMutation.mockReset();
    queueMutation.mockReset();
    interruptMutation.mockReset();
    goalMutation.mockReset();
    settingsMutation.mockReset();
    useSkillsList.mockReset();
    getDesktopUiPolicy.mockReset();
    getDesktopUiPolicy.mockResolvedValue({ hiddenSkills: [] });
    useFileMentionSearch.mockReset().mockReturnValue({ files: [], isLoading: false, error: null });
    useSkillsList.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      isError: false,
      error: null,
    });
    useCollaborationModes.mockReturnValue({
      data: {
        data: [
          {
            name: "Plan",
            mode: "plan",
            model: null,
            reasoning_effort: "medium",
          },
          {
            name: "Default",
            mode: "default",
            model: null,
            reasoning_effort: null,
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
    sendMutation.mockResolvedValue({});
    storeChatAttachment.mockResolvedValue(".ruxex/attachments/unique-notes.txt");
    archiveMutation.mockResolvedValue({});
    compactMutation.mockResolvedValue({});
    steerMutation.mockResolvedValue({});
    queueMutation.mockResolvedValue({});
    interruptMutation.mockResolvedValue({});
    goalMutation.mockResolvedValue({});
    settingsMutation.mockResolvedValue({});
  });

  it("shows a file drop target over the composer during an in-bounds native drag", async () => {
    useComposerFileDrop.mockReturnValue(true);
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);

    expect(screen.getByRole("status").textContent).toBe("Drop files here");
  });

  it("renders the active turn interrupt as an icon-only button", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId="turn-1" />);

    const stop = screen.getByRole("button", { name: "Stop" });
    expect(stop.className).toContain("btn-square");
    expect(stop.textContent).not.toContain("Stop");
    expect(stop.getAttribute("title")).toBe("Stop");
  });

  it("shows slash commands above and outside the composer form", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/" },
    });

    const palette = screen.getByRole("listbox", { name: "Slash commands" });
    expect(palette.closest("form")).toBeNull();
    expect(screen.getByRole("option", { name: "Archive" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Compact" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Goal" })).toBeTruthy();
    const archive = screen.getByRole("option", { name: "Archive" });
    const message = screen.getByLabelText("Message");
    await waitFor(() => expect(message.getAttribute("aria-activedescendant")).toBe(archive.id));
    expect(archive.dataset.active).toBe("true");
  });

  it("searches the thread workspace and inserts a file mention from the palette", async () => {
    const file: FuzzyFileSearchResult = {
      root: "/workspace/project",
      path: "src/main.rs",
      match_type: "file",
      file_name: "main.rs",
      score: 100,
      indices: null,
    };
    useFileMentionSearch.mockReturnValue({ files: [file], isLoading: false, error: null });
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@" } });
    expect(screen.getByRole("status").textContent).toContain("File search");
    expect(screen.getByText("Type a file name to search")).toBeTruthy();
    expect(message.getAttribute("role")).not.toBe("combobox");
    expect(message.getAttribute("aria-activedescendant")).toBeNull();

    fireEvent.change(message, { target: { value: "@src" } });

    const palette = screen.getByRole("listbox", { name: "Files" });
    expect(palette.closest("form")).toBeNull();
    await waitFor(() => expect(useFileMentionSearch).toHaveBeenLastCalledWith("/workspace/project", "src"));
    expect(screen.getByRole("option", { name: "src/main.rs" })).toBeTruthy();

    fireEvent.keyDown(message, { key: "Enter" });
    expect((message as HTMLTextAreaElement).value).toBe("@src/main.rs ");
  });

  it("closes the file palette on Escape or when the cursor leaves the mention", async () => {
    useFileMentionSearch.mockReturnValue({ files: [], isLoading: false, error: null });
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@src" } });
    expect(screen.getByRole("listbox", { name: "Files" })).toBeTruthy();
    fireEvent.keyDown(message, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Files" })).toBeNull();

    fireEvent.change(message, { target: { value: "@src" } });
    expect(screen.queryByRole("listbox", { name: "Files" })).toBeNull();

    fireEvent.change(message, { target: { value: "contact@example.com" } });
    expect(screen.queryByRole("listbox", { name: "Files" })).toBeNull();
    fireEvent.change(message, { target: { value: "@src" } });
    expect(screen.getByRole("listbox", { name: "Files" })).toBeTruthy();
  });

  it("does not show file suggestions without a thread workspace", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "@src" } });

    expect(screen.getByRole("status").textContent).toContain("File search is unavailable in this chat");
    expect(useFileMentionSearch).toHaveBeenLastCalledWith(null, "src");
  });

  it("does not show file-search guidance in goal mode", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "@" } });

    expect(screen.queryByText("File search")).toBeNull();
  });

  it("keeps sending available when file search fails", async () => {
    useFileMentionSearch.mockReturnValue({ files: [], isLoading: false, error: new Error("search failed") });
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "@src" } });
    expect(screen.getByRole("alert").textContent).toContain("Unable to search files");
    fireEvent.submit(message.closest("form") as HTMLFormElement);

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
  });

  it("hides product-disabled Skills from the slash palette", async () => {
    getDesktopUiPolicy.mockResolvedValue({ hiddenSkills: ["imagegen"] });
    useSkillsList.mockReturnValue({
      data: {
        data: [
          {
            cwd: "/workspace",
            skills: [
              {
                name: "imagegen",
                description: "Generate images",
                path: "/workspace/.agents/skills/imagegen",
                scope: "system",
                enabled: false,
                pluginId: null,
              },
              {
                name: "review",
                description: "Review changes",
                path: "/workspace/.agents/skills/review",
                scope: "repo",
                enabled: true,
                pluginId: null,
              },
            ],
            errors: [],
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/" },
    });

    await waitFor(() => {
      expect(screen.queryByRole("option", { name: "imagegen" })).toBeNull();
      expect(screen.getByRole("option", { name: "review" })).toBeTruthy();
    });
  });

  it("hides App Server-disabled Skills from the slash palette", async () => {
    useSkillsList.mockReturnValue({
      data: {
        data: [
          {
            cwd: "/workspace",
            skills: [
              {
                name: "imagegen",
                description: "Generate images",
                path: "/workspace/.agents/skills/imagegen",
                scope: "system",
                enabled: false,
                pluginId: null,
              },
              {
                name: "review",
                description: "Review changes",
                path: "/workspace/.agents/skills/review",
                scope: "repo",
                enabled: true,
                pluginId: null,
              },
            ],
            errors: [],
          },
        ],
      },
      isLoading: false,
      isError: false,
      error: null,
    });
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/" },
    });

    await waitFor(() => {
      expect(screen.queryByRole("option", { name: "imagegen" })).toBeNull();
      expect(screen.getByRole("option", { name: "review" })).toBeTruthy();
    });
  });

  it("shows a selected skill chip and removes it without losing the message", async () => {
    const skill = {
      name: "review",
      description: "Review the current changes",
      path: "/workspace/.agents/skills/review",
      scope: "repo",
      enabled: true,
      pluginId: null,
      interface: {
        iconSmall: "/workspace/.agents/skills/review/assets/icon.svg",
        iconSmallUrl: null,
        iconLargeUrl: null,
      },
    };
    useSkillsList.mockReturnValue({
      data: { data: [{ cwd: "/workspace", skills: [skill], errors: [] }] },
      isLoading: false,
      isError: false,
      error: null,
    });
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/review Explain the changes" },
    });
    fireEvent.click(screen.getByRole("option", { name: "review" }));

    expect(screen.getByRole("status", { name: "Selected skill: review" })).toBeTruthy();
    expect(screen.getByTestId("skill-icon-review").getAttribute("data-icon-path")).toBe(
      "/workspace/.agents/skills/review/assets/icon.svg",
    );
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Explain the changes");
    fireEvent.click(screen.getByRole("button", { name: "Remove skill review" }));
    expect(screen.queryByRole("status", { name: "Selected skill: review" })).toBeNull();
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Explain the changes");
  });

  it("clears a selected skill when switching to goal mode", async () => {
    const skill = {
      name: "review",
      description: "Review the current changes",
      path: "/workspace/.agents/skills/review",
      scope: "repo",
      enabled: true,
      pluginId: null,
    };
    useSkillsList.mockReturnValue({
      data: { data: [{ cwd: "/workspace", skills: [skill], errors: [] }] },
      isLoading: false,
      isError: false,
      error: null,
    });
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/review Set the objective" },
    });
    fireEvent.click(screen.getByRole("option", { name: "review" }));
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));

    expect(screen.queryByRole("status", { name: "Selected skill: review" })).toBeNull();
  });

  it.each([
    ["send", "Send", sendMutation, null],
    ["steer", "Steer", steerMutation, "turn-1"],
    ["queue", "Queue", queueMutation, "turn-1"],
  ] as const)("includes the selected skill in %s input", async (_mode, submitLabel, mutation, activeTurnId) => {
    const skill = {
      name: "review",
      description: "Review the current changes",
      path: "/workspace/.agents/skills/review",
      scope: "repo",
      enabled: true,
      pluginId: null,
    };
    useSkillsList.mockReturnValue({
      data: { data: [{ cwd: "/workspace", skills: [skill], errors: [] }] },
      isLoading: false,
      isError: false,
      error: null,
    });
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={activeTurnId} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/review Explain the changes" },
    });
    fireEvent.click(screen.getByRole("option", { name: "review" }));
    if (_mode !== "send") {
      fireEvent.click(screen.getByLabelText("Submission mode menu"));
      fireEvent.click(screen.getByRole("menuitem", { name: new RegExp(submitLabel) }));
    }
    fireEvent.click(screen.getByRole("button", { name: submitLabel }));

    await waitFor(() => expect(mutation).toHaveBeenCalled());
    expect(mutation).toHaveBeenCalledWith({
      threadId: "thread-1",
      ...(submitLabel === "Steer" ? { expectedTurnId: "turn-1" } : {}),
      input: [
        {
          type: "skill",
          name: "review",
          path: "/workspace/.agents/skills/review",
        },
        { type: "text", text: "Explain the changes", text_elements: [] },
      ],
      ...(submitLabel === "Send" ? { model: "ruxex", effort: "medium" } : {}),
    });
  });

  it("uses the configured assistant name in the message placeholder", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);

    expect(screen.getByLabelText("Message").getAttribute("placeholder")).toBe(
      "Ask Example Assistant to work on something…",
    );
  });

  it("disables empty sends and hides submission modes without an active turn", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);

    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    expect(screen.queryByLabelText("Submission mode menu")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" }).textContent).toBe("");
  });

  it("submits with Ctrl+Enter but keeps Enter and Shift+Enter as newlines", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "Send this" } });

    fireEvent.keyDown(message, { key: "Enter" });
    fireEvent.keyDown(message, { key: "Enter", shiftKey: true });
    expect(sendMutation).not.toHaveBeenCalled();

    fireEvent.keyDown(message, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
  });

  it("keeps the editable input after sending a rendered message", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "# Preview this" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("submits through supplied actions without invoking the app server", async () => {
    const { Composer } = await import("./Composer");
    const submit = vi.fn().mockResolvedValue(undefined);
    const actions = {
      isPending: false,
      error: null,
      submit,
      archive: vi.fn(),
      compact: vi.fn(),
      interrupt: vi.fn(),
      updateSettings: vi.fn(),
    };
    render(<Composer threadId="catalog-thread" activeTurnId={null} actions={actions} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Preview message" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(sendMutation).not.toHaveBeenCalled();
  });

  it.each([
    ["Archive", archiveMutation],
    ["Compact", compactMutation],
  ] as const)("executes %s immediately when selected", async (label, mutation) => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: `/${label.toLowerCase()}` },
    });
    fireEvent.click(screen.getByRole("option", { name: label }));

    await waitFor(() => expect(mutation).toHaveBeenCalledWith({ threadId: "thread-1" }));
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("");
  });

  it("waits for goal text and submission before starting the goal", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "/goal Ship the redesign" },
    });
    fireEvent.click(screen.getByRole("option", { name: "Goal" }));

    expect(goalMutation).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Ship the redesign");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(goalMutation).toHaveBeenCalledWith({
        threadId: "thread-1",
        objective: "Ship the redesign",
        status: "active",
      }),
    );
    expect(sendMutation).not.toHaveBeenCalled();
  });

  it("shows active goal and plan mode indicators outside the options menu", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Plan mode" }));

    expect(screen.getByRole("status", { name: "Goal mode active" })).toBeTruthy();
    expect(screen.getByRole("status", { name: "Plan mode active" })).toBeTruthy();
  });

  it("allows goal mode to be dismissed from its active indicator", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));

    const activeGoal = screen.getByRole("status", {
      name: "Goal mode active",
    });
    const disableButton = screen.getByRole("button", {
      name: "Disable goal mode",
    });
    expect(disableButton.className).not.toContain("opacity-0");
    expect(activeGoal.firstElementChild).toBe(disableButton);
    const permission = screen.getByLabelText("Permission mode");
    expect(permission.compareDocumentPosition(activeGoal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Disable goal mode" }));

    expect(screen.queryByRole("status", { name: "Goal mode active" })).toBeNull();
  });

  it("prefixes stored non-image paths and sends files from the thread CWD", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/notes.txt"]);
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach file" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Selected attachment: notes.txt" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Review this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
    expect(storeChatAttachment).toHaveBeenCalledWith("/workspace/project", "/tmp/notes.txt");
    expect(sendMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          { type: "text", text: "Attached File: .ruxex/attachments/unique-notes.txt\nReview this", text_elements: [] },
        ],
      }),
    );
  });

  it("keeps a selected file after a failed send for retry", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/notes.txt"]);
    sendMutation.mockRejectedValueOnce(new Error("send failed"));
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach file" }));
    await screen.findByRole("group", { name: "Selected attachment: notes.txt" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
    expect(screen.getByRole("group", { name: "Selected attachment: notes.txt" })).toBeTruthy();
  });

  it("keeps Enter and Shift+Enter for newlines and sends with Ctrl+Enter", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "Do the work" } });

    fireEvent.keyDown(message, { key: "Enter", shiftKey: false });
    expect(sendMutation).not.toHaveBeenCalled();

    fireEvent.keyDown(message, { key: "Enter", shiftKey: true });
    expect(sendMutation).not.toHaveBeenCalled();

    fireEvent.keyDown(message, { key: "Enter", ctrlKey: true });

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
    expect(sendMutation).toHaveBeenCalledWith({
      threadId: "thread-1",
      input: [{ type: "text", text: "Do the work", text_elements: [] }],
      model: "ruxex",
      effort: "medium",
    });
  });

  it("does not send while an IME composition is active", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    const message = screen.getByLabelText("Message");
    fireEvent.change(message, { target: { value: "入力中" } });
    fireEvent.keyDown(message, {
      key: "Enter",
      ctrlKey: true,
      isComposing: true,
    });

    await waitFor(() => expect(sendMutation).not.toHaveBeenCalled());
  });

  it("does not submit an empty message with Ctrl+Enter", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.keyDown(screen.getByLabelText("Message"), {
      key: "Enter",
      ctrlKey: true,
    });

    await waitFor(() => expect(sendMutation).not.toHaveBeenCalled());
  });

  it("uses the selected queue mode from the submission menu", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId="turn-1" />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Queue this" },
    });
    fireEvent.click(screen.getByLabelText("Submission mode menu"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Queue/ }));
    fireEvent.click(screen.getByRole("button", { name: "Queue" }));

    await waitFor(() => expect(queueMutation).toHaveBeenCalled());
    expect(queueMutation).toHaveBeenCalledWith({
      threadId: "thread-1",
      input: [{ type: "text", text: "Queue this", text_elements: [] }],
    });
  });

  it("keeps attachments and explains why they cannot be used to set a goal", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/notes.txt"]);
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach file" }));
    await screen.findByRole("group", { name: "Selected attachment: notes.txt" });
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Review this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Remove attachments to set a goal.")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Selected attachment: notes.txt" })).toBeTruthy();
    expect(goalMutation).not.toHaveBeenCalled();
    expect(storeChatAttachment).not.toHaveBeenCalled();
  });

  it("allows a file-only message", async () => {
    chooseChatAttachmentPaths.mockResolvedValueOnce(["/tmp/notes.txt"]);
    const { Composer } = await import("./Composer");

    render(<Composer cwd="/workspace/project" threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Attach file" }));
    await screen.findByRole("group", { name: "Selected attachment: notes.txt" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(sendMutation).toHaveBeenCalled());
    expect(sendMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [{ type: "text", text: "Attached File: .ruxex/attachments/unique-notes.txt", text_elements: [] }],
      }),
    );
  });

  it("sets the message as a thread goal instead of starting a turn", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Ship the chat redesign" },
    });
    fireEvent.click(screen.getByLabelText("Composer options"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Goal mode" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(goalMutation).toHaveBeenCalled());
    expect(goalMutation).toHaveBeenCalledWith({
      threadId: "thread-1",
      objective: "Ship the chat redesign",
      status: "active",
    });
    expect(sendMutation).not.toHaveBeenCalled();
    expect(screen.queryByRole("status", { name: "Goal mode active" })).toBeNull();
  });

  it("uses the first model and medium effort when no selection was saved", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);

    const control = screen.getByLabelText("Model and effort");
    expect(control.textContent).toContain("Ruxex");
    expect(control.textContent).toContain("medium");
  });

  it("uses the previous model and effort as the next starting selection", async () => {
    localStorage.setItem(COMPOSER_SELECTION_KEY, JSON.stringify({ model: "ruxex", effort: "high" }));
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);

    const control = screen.getByLabelText("Model and effort");
    expect(control.textContent).toContain("Ruxex");
    expect(control.textContent).toContain("high");
  });

  it("prefills the message field with an edited prompt", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} initialMessage="Original prompt" />);

    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Original prompt");
  });

  it("updates model, effort, and permission settings from the controls", async () => {
    const { Composer } = await import("./Composer");

    render(<Composer threadId="thread-1" activeTurnId={null} />);
    fireEvent.click(screen.getByLabelText("Model and effort"));
    expect(screen.queryByRole("option", { name: "Default model" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Default effort" })).toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.getByLabelText("Model and effort").closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByLabelText("Model and effort"));
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "ruxex" },
    });
    expect(screen.getByLabelText("Model and effort").closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByLabelText("Model and effort"));
    fireEvent.change(screen.getByLabelText("Effort"), {
      target: { value: "high" },
    });
    expect(screen.getByLabelText("Model and effort").closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByLabelText("Permission mode"));
    await waitFor(() => {
      expect((screen.getByRole("menuitem", { name: "Full access" }) as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Full access" }));

    await waitFor(() => expect(settingsMutation).toHaveBeenCalledTimes(3));
    expect(settingsMutation).toHaveBeenNthCalledWith(1, {
      threadId: "thread-1",
      model: "ruxex",
    });
    expect(settingsMutation).toHaveBeenNthCalledWith(2, {
      threadId: "thread-1",
      effort: "high",
    });
    expect(settingsMutation).toHaveBeenNthCalledWith(3, {
      threadId: "thread-1",
      approvalPolicy: "never",
      sandboxPolicy: { type: "dangerFullAccess" },
    });
    expect(JSON.parse(localStorage.getItem(COMPOSER_SELECTION_KEY) ?? "{}")).toEqual({
      model: "ruxex",
      effort: "high",
    });
  });
});
