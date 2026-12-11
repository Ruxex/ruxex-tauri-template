import { useTranslation } from "react-i18next";
import { InformationCircleIcon, PaperAirplaneIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import defaultAppIconUrl from "../../../../src-tauri/icons/icon.png";
import { useBranding } from "@/app/branding-context";
import { useGoblinSettings } from "@/app/goblin-mode";
import { formatErrorMessage } from "@/app/error-message";
import { createChatWorkspace } from "@/platform/chat-workspace";
import {
  useAllProjectList,
  useAccount,
  useCollaborationModes,
  useCreateThread,
  useModelList,
  useProject,
  useSendMessage,
  useSetThreadGoal,
  useAppServerConnected,
} from "@/app-server/hooks";
import type { v2 } from "@/protocol";
import { ProjectSelector } from "@/components/b-control/chats/ProjectSelector";
import { useChatAttachments } from "@/components/b-control/conversation/useChatAttachments";
import { useComposerFileDrop } from "@/components/b-control/conversation/useComposerFileDrop";
import { ComposerOptions } from "@/components/b-control/conversation/ComposerOptions";
import { PermissionMenu } from "@/components/b-control/conversation/PermissionMenu";
import { ComposerSettings } from "@/components/b-control/conversation/ComposerSettings";
import { ComposerTextInput } from "@/components/c-pattern/conversation/ComposerTextInput";
import {
  FileMentionPalette,
  type FileMentionPaletteHandle,
} from "@/components/c-pattern/conversation/FileMentionPalette";
import { useFileMentionSearch } from "@/components/c-pattern/conversation/useFileMentionSearch";
import type { ComposerInputContext } from "@/components/b-control/conversation/ComposerMessageInput";
import { getFileMentionTokenKey } from "@/components/b-control/conversation/file-mention";
import { planCollaborationMode } from "@/components/c-pattern/conversation/collaboration-model";
import { isComposerSubmitShortcut } from "@/components/b-control/conversation/composer-model";
import { SelectedComposerSkill } from "@/components/c-pattern/conversation/SelectedComposerSkill";
import {
  SlashCommandPalette,
  type SlashCommandPaletteHandle,
} from "@/components/c-pattern/conversation/SlashCommandPalette";
import {
  getSlashCommandInput,
  type SlashCommandId,
  selectSlashCommand,
  selectSlashSkill,
} from "@/components/b-control/conversation/slash-command";
import { useComposerSelection } from "@/components/c-pattern/conversation/useComposerSelection";
import { useComposerPermission } from "@/components/c-pattern/conversation/useComposerPermission";
import { useComposerSkills } from "@/components/c-pattern/conversation/useComposerSkills";
import { NewProjectDialog } from "@/components/c-pattern/projects/NewProjectDialog";

type MutationAction<Params, Result> = {
  isPending: boolean;
  error: Error | null;
  mutateAsync: (params: Params) => Promise<Result>;
};
export type NewChatActions = {
  createWorkspace: () => Promise<string>;
  createThread: MutationAction<
    v2.ThreadStartParams,
    Pick<v2.ThreadStartResponse, "model" | "reasoningEffort"> & {
      thread: { id: string };
      goblinMode?: boolean;
    }
  >;
  sendMessage: MutationAction<v2.TurnStartParams, unknown>;
  setGoal: MutationAction<v2.ThreadGoalSetParams, unknown>;
};
type NewChatComposerProps = {
  projectId?: string;
  actions?: NewChatActions;
  renderProjectDialog?: (onClose: () => void, onCreated: (id: string) => void) => ReactNode;
};

function getNewChatInitialState(state: unknown) {
  if (!state || typeof state !== "object") return { initialMessage: "", cwd: undefined };

  const values = state as Record<string, unknown>;
  return {
    initialMessage: typeof values.initialMessage === "string" ? values.initialMessage : "",
    cwd: typeof values.cwd === "string" && values.cwd.trim() ? values.cwd : undefined,
  };
}

function renderStartScreenTip(tip: string) {
  let tokenOccurrence = 0;
  return tip.split(/(\/goal|@)/g).map((part) => {
    if (part !== "/goal" && part !== "@") return part;

    const key = `${part}-${tokenOccurrence}`;
    tokenOccurrence += 1;
    return (
      <code className="rounded bg-primary/10 px-1 py-0.5 font-mono text-xs font-semibold text-primary" key={key}>
        {part}
      </code>
    );
  });
}

export function NewChatComposer(props: NewChatComposerProps) {
  if (props.actions) return <NewChatComposerContent {...props} actions={props.actions} appServerConnected />;
  return <ConnectedNewChatComposer {...props} />;
}

function ConnectedNewChatComposer(props: NewChatComposerProps) {
  const appServerConnected = useAppServerConnected();
  const createThread = useCreateThread();
  const sendMessage = useSendMessage();
  const setGoal = useSetThreadGoal();
  return (
    <NewChatComposerContent
      {...props}
      actions={{ createWorkspace: createChatWorkspace, createThread, sendMessage, setGoal }}
      appServerConnected={appServerConnected}
    />
  );
}

function NewChatComposerContent({
  projectId,
  actions,
  renderProjectDialog,
  appServerConnected,
}: NewChatComposerProps & { actions: NewChatActions; appServerConnected: boolean }) {
  const { t } = useTranslation("chats");
  const { t: tConversation } = useTranslation("conversation");

  const branding = useBranding();
  const goblin = useGoblinSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const loginRequired = account.data?.authStatus === "unauthenticated";
  const models = useModelList();
  const { skills, visibleSkills } = useComposerSkills();
  const collaborationModes = useCollaborationModes();
  const projects = useAllProjectList({
    sortKey: "position",
    sortDirection: "asc",
  });
  const initialState = getNewChatInitialState(location.state);
  const [selectedProjectId, setSelectedProjectId] = useState(projectId ?? "");
  const [message, setMessage] = useState(initialState.initialMessage);
  const [slashCommandsDismissed, setSlashCommandsDismissed] = useState(false);
  const [goalMode, setGoalMode] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<unknown>(null);
  const [attachmentSubmissionError, setAttachmentSubmissionError] = useState<string | null>(null);
  const [selectedSkill, setSelectedSkill] = useState<Pick<v2.SkillMetadata, "name" | "path" | "interface"> | null>(
    null,
  );
  const [showNewProjectDialog, setShowNewProjectDialog] = useState(false);
  const editorRef = useRef<HTMLElement>(null);
  const slashPaletteRef = useRef<SlashCommandPaletteHandle>(null);
  const fileMentionPaletteRef = useRef<FileMentionPaletteHandle>(null);
  const dismissedFileMentionKeyRef = useRef<string | null>(null);
  const [fileMentionContext, setFileMentionContext] = useState<Extract<ComposerInputContext, { kind: "file" }> | null>(
    null,
  );
  const project = useProject(selectedProjectId);
  const { createThread, sendMessage, setGoal } = actions;
  const { effort, model, setEffort, setModel } = useComposerSelection(models.data?.data ?? []);
  const { permissionMode, setPermissionMode } = useComposerPermission();
  const goblinForcesFullAccess = goblin.enabled && goblin.forceFullAccess !== false;
  const newThreadPermissionMode = goblinForcesFullAccess ? "full-access" : permissionMode;
  const planModeRequest = planCollaborationMode(collaborationModes.data?.data ?? [], model, effort);
  const slashCommandInput = getSlashCommandInput(message);
  const showSlashCommands = slashCommandInput !== null && !goalMode && !slashCommandsDismissed;
  const fileSearchRoot =
    selectedProjectId && !project.isLoading ? (project.data?.project.roots[0]?.path ?? null) : null;
  const showFileMentions = fileMentionContext !== null && !goalMode && !showSlashCommands;
  const fileMentionMode = !fileSearchRoot ? "unavailable" : fileMentionContext?.token.query ? "results" : "hint";
  const showFileMentionOptions = showFileMentions && fileMentionMode === "results";
  const fileSearch = useFileMentionSearch(fileSearchRoot, fileMentionContext?.token.query ?? null);

  const handleActiveOptionChange = useCallback((id: string | null) => {
    if (id) editorRef.current?.setAttribute("aria-activedescendant", id);
    else editorRef.current?.removeAttribute("aria-activedescendant");
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (!showSlashCommands && !showFileMentionOptions) {
      editor.removeAttribute("role");
      editor.removeAttribute("aria-haspopup");
      editor.removeAttribute("aria-autocomplete");
      editor.removeAttribute("aria-expanded");
      editor.removeAttribute("aria-controls");
      editor.removeAttribute("aria-activedescendant");
      return;
    }
    editor.setAttribute("role", "combobox");
    editor.setAttribute("aria-haspopup", "listbox");
    editor.setAttribute("aria-autocomplete", "list");
    editor.setAttribute("aria-expanded", "true");
    editor.setAttribute("aria-controls", showFileMentionOptions ? "file-mention-palette" : "slash-command-palette");
  }, [showFileMentionOptions, showSlashCommands]);

  const handleInputContext = useCallback((input: ComposerInputContext | null) => {
    let fileInput = input?.kind === "file" ? input : null;
    if (!fileInput) {
      dismissedFileMentionKeyRef.current = null;
    } else {
      const tokenKey = getFileMentionTokenKey(fileInput.token);
      if (dismissedFileMentionKeyRef.current === tokenKey) fileInput = null;
      else dismissedFileMentionKeyRef.current = null;
    }
    setFileMentionContext(fileInput);
  }, []);

  const handleFileMentionSelect = useCallback(
    (file: { path: string }) => {
      fileMentionContext?.insertMention(file.path);
      dismissedFileMentionKeyRef.current = null;
      setFileMentionContext(null);
      editorRef.current?.focus();
    },
    [fileMentionContext],
  );

  const dismissFileMentionPalette = useCallback(() => {
    if (fileMentionContext) {
      dismissedFileMentionKeyRef.current = getFileMentionTokenKey(fileMentionContext.token);
    }
    setFileMentionContext(null);
    editorRef.current?.focus();
  }, [fileMentionContext]);

  const { attachments, attachmentError, addFiles, chooseFiles, removeFile, resetAttachments, prepareInputs } =
    useChatAttachments();
  const composerRef = useRef<HTMLFormElement>(null);
  const isFileDragOver = useComposerFileDrop(composerRef, addFiles);
  const { t: tCommon } = useTranslation("common");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (goalMode && attachments.length > 0) {
      setAttachmentSubmissionError(tCommon("removeAttachmentsToSetGoal"));
      return;
    }
    setAttachmentSubmissionError(null);
    const text = message.trim();
    if (
      (!text && attachments.length === 0) ||
      (goalMode && !text) ||
      createThread.isPending ||
      sendMessage.isPending ||
      setGoal.isPending ||
      !appServerConnected ||
      loginRequired
    ) {
      return;
    }

    try {
      const root = project.data?.project.roots[0]?.path;
      setWorkspaceError(null);
      const handedOffRoot = project.data?.project.roots.find(({ path }) => path === initialState.cwd)?.path;
      let cwd = projectId && selectedProjectId === projectId ? (handedOffRoot ?? root) : root;
      if (!selectedProjectId) {
        try {
          cwd = await actions.createWorkspace();
        } catch (workspaceCreationError) {
          setWorkspaceError(workspaceCreationError);
          return;
        }
      }
      const permissionSettings = {
        ask: {
          approvalPolicy: "on-request" as const,
          sandbox: "workspace-write" as const,
        },
        "read-only": {
          approvalPolicy: "on-request" as const,
          sandbox: "read-only" as const,
        },
        "full-access": {
          approvalPolicy: "never" as const,
          sandbox: "danger-full-access" as const,
        },
      }[newThreadPermissionMode];
      const thread = await createThread.mutateAsync({
        ...(model ? { model } : {}),
        ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
        ...(cwd ? { cwd } : {}),
        ...permissionSettings,
        ...(effort ? { config: { model_reasoning_effort: effort } } : {}),
      });

      if (goalMode && !thread.goblinMode) {
        await setGoal.mutateAsync({
          threadId: thread.thread.id,
          objective: text,
          status: "active",
        });
      } else {
        let initialPlanModeRequest = planModeRequest;
        if (thread.goblinMode) {
          const goblinPlanMode = planCollaborationMode(
            collaborationModes.data?.data ?? [],
            thread.model,
            thread.reasoningEffort ?? "",
          );
          if (goblinPlanMode) {
            initialPlanModeRequest = {
              ...goblinPlanMode,
              settings: {
                ...goblinPlanMode.settings,
                model: thread.model,
                reasoning_effort: thread.reasoningEffort,
              },
            };
          }
        }
        const input: v2.UserInput[] = selectedSkill
          ? [
              {
                type: "skill",
                name: selectedSkill.name,
                path: selectedSkill.path,
              },
            ]
          : [];
        const preparedAttachments = await prepareInputs(cwd);
        const attachmentLines = preparedAttachments.attachedFilePaths.map((path) => `Attached File: ${path}`);
        const userText = [...attachmentLines, ...(text ? [text] : [])].join("\n");
        if (userText) input.push({ type: "text", text: userText, text_elements: [] });
        if (preparedAttachments.imageInputs.length) input.unshift(...preparedAttachments.imageInputs);
        await sendMessage.mutateAsync({
          threadId: thread.thread.id,
          input,
          ...(planMode ? { collaborationMode: initialPlanModeRequest } : {}),
        });
      }
      setMessage("");
      setSelectedSkill(null);
      resetAttachments();
      navigate(`/chat/${thread.thread.id}`);
    } catch {
      // The composer retains attachments and renders errors from its current action.
    }
  }

  function handleMessageKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (showFileMentions) {
      fileMentionPaletteRef.current?.handleKeyDown(event);
      if (event.defaultPrevented) return;
    }
    if (showSlashCommands) {
      slashPaletteRef.current?.handleKeyDown(event);
      if (event.defaultPrevented) return;
    }
    if (!isComposerSubmitShortcut(event)) {
      return;
    }
    event.preventDefault();
    event.currentTarget.closest("form")?.requestSubmit();
  }

  function handleSlashCommandSelect(command: SlashCommandId) {
    const selection = selectSlashCommand(message, command);
    if (selection.kind !== "goal") {
      return;
    }
    setGoalMode(true);
    setSelectedSkill(null);
    setMessage(selection.message);
    editorRef.current?.focus();
  }

  function handleSlashSkillSelect(skill: v2.SkillMetadata) {
    const selection = selectSlashSkill(message, skill);
    setSelectedSkill({
      name: selection.skill.name,
      path: selection.skill.path,
      interface: skill.interface,
    });
    setMessage(selection.message);
    editorRef.current?.focus();
  }

  const isPending = createThread.isPending || sendMessage.isPending || setGoal.isPending;
  const composerDisabled = isPending || !appServerConnected || loginRequired || goblin.isLoading;
  const isProjectLoading = Boolean(selectedProjectId && project.isLoading);
  const error =
    workspaceError ??
    attachmentSubmissionError ??
    attachmentError ??
    createThread.error ??
    sendMessage.error ??
    setGoal.error;
  const canSubmit = Boolean(message.trim() || attachments.length > 0) && !(goalMode && !message.trim());

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-4 pb-8 text-center">
        {loginRequired ? (
          <div
            className="alert alert-vertical alert-outline border-base-300 mx-auto grid-cols-1 w-full max-w-3xl place-items-start gap-4 px-8 py-7 text-start"
            role="status"
          >
            <div className="flex w-full items-center gap-4">
              <InformationCircleIcon aria-hidden="true" className="size-8 shrink-0" />
              <h1 className="min-w-0 flex-1 text-xl font-semibold tracking-tight sm:text-2xl">{t("loginRequired")}</h1>
            </div>
            <div className="mt-6 flex w-full justify-end">
              <Link className="btn btn-primary btn-sm" to="/settings/account">
                {t("accountSettings")}
              </Link>
            </div>
          </div>
        ) : (
          <>
            <img
              alt={branding?.appName ?? "Ruxex"}
              className="mb-5 size-16 object-contain"
              height={64}
              src={branding?.startScreenLogoUrl || defaultAppIconUrl}
              width={64}
            />
            <h1 className="text-center text-3xl font-semibold tracking-tight sm:text-4xl">
              {t(goblin.enabled ? "goblinModeGreeting" : "letsGetStarted")}
            </h1>
            <aside
              aria-label={t("tipsLabel")}
              className="mt-5 w-full max-w-sm rounded-box border border-base-300 px-3 py-2.5 text-left"
            >
              <div className="space-y-1 text-sm text-base-content/70">
                <p>{renderStartScreenTip(t("startScreenSlashTip"))}</p>
                <p>{renderStartScreenTip(t("startScreenMentionTip"))}</p>
              </div>
            </aside>
          </>
        )}
      </div>
      <div className="mx-auto w-full max-w-3xl">
        <div className="mb-1 w-fit max-w-full rounded-box border border-base-300 bg-base-100 px-2 py-0.5">
          <ProjectSelector
            disabled={composerDisabled}
            isError={projects.isError}
            isLoading={projects.isLoading}
            isRetrying={projects.isFetching}
            onChange={setSelectedProjectId}
            onCreateProject={() => setShowNewProjectDialog(true)}
            onRetry={() => void projects.refetch()}
            projects={projects.data?.data ?? []}
            value={selectedProjectId}
          />
        </div>
        {showFileMentions && (
          <FileMentionPalette
            disabled={composerDisabled}
            error={fileSearch.error}
            files={fileSearch.files}
            id="file-mention-palette"
            isLoading={fileSearch.isLoading}
            mode={fileMentionMode}
            onActiveOptionChange={handleActiveOptionChange}
            onDismiss={dismissFileMentionPalette}
            onSelect={handleFileMentionSelect}
            ref={fileMentionPaletteRef}
            unavailableMessage={tConversation(selectedProjectId ? "fileSearchUnavailable" : "fileSearchSelectProject")}
          />
        )}
        {showSlashCommands && (
          <SlashCommandPalette
            commands={["goal"]}
            disabled={composerDisabled}
            id="slash-command-palette"
            onActiveOptionChange={handleActiveOptionChange}
            onDismiss={() => {
              setSlashCommandsDismissed(true);
              editorRef.current?.focus();
            }}
            onSelect={handleSlashCommandSelect}
            onSelectSkill={handleSlashSkillSelect}
            query={slashCommandInput?.query}
            ref={slashPaletteRef}
            skills={visibleSkills}
            skillsError={skills.isError ? formatErrorMessage(skills.error) : null}
            skillsLoading={skills.isLoading}
          />
        )}
        <form
          ref={composerRef}
          className="relative rounded-box border border-base-300 bg-base-100 p-3 shadow-sm"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <ComposerTextInput
            attachments={attachments}
            disabled={composerDisabled}
            onChange={(value) => {
              setSlashCommandsDismissed(false);
              setMessage(value);
            }}
            onEditorReady={(element) => {
              editorRef.current = element;
            }}
            onInputContext={handleInputContext}
            onKeyDown={handleMessageKeyDown}
            onRemoveAttachment={removeFile}
            placeholder={branding ? t("askNamedAssistant", { name: branding.assistantName }) : t("askAssistant")}
            value={message}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ComposerOptions
                disabled={composerDisabled}
                goalMode={goalMode}
                onAttach={() => void chooseFiles()}
                onGoalModeChange={() => {
                  setGoalMode((value) => !value);
                  setSelectedSkill(null);
                }}
                onPlanModeChange={() => setPlanMode((value) => !value)}
                planModeDisabled={!planModeRequest}
                planMode={planMode}
              />
              {selectedSkill && (
                <SelectedComposerSkill onRemove={() => setSelectedSkill(null)} skill={selectedSkill} />
              )}
              {goalMode && (
                <span
                  aria-label={t("goalModeActive")}
                  className="badge badge-primary badge-sm group gap-1"
                  role="status"
                >
                  <button
                    aria-label={t("disableGoalMode")}
                    className="btn btn-ghost btn-circle btn-xs size-4 min-h-4 p-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    onClick={() => setGoalMode(false)}
                    type="button"
                  >
                    <XMarkIcon aria-hidden="true" className="size-3" />
                  </button>
                  {t("goal")}
                </span>
              )}
              <PermissionMenu
                disabled={composerDisabled || goblin.isLoading || goblin.isUpdating}
                locked={goblinForcesFullAccess}
                mode={newThreadPermissionMode}
                onModeChange={setPermissionMode}
              />
              {planMode && (
                <span aria-label={t("planModeActive")} className="badge badge-secondary badge-sm gap-1" role="status">
                  <button
                    aria-label={t("disablePlanMode")}
                    className="btn btn-ghost btn-circle btn-xs size-4 min-h-4 p-0 text-secondary-content hover:bg-secondary-content/10"
                    onClick={() => setPlanMode(false)}
                    type="button"
                  >
                    <XMarkIcon aria-hidden="true" className="size-3" />
                  </button>
                  {t("plan")}
                </span>
              )}
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-2">
              <ComposerSettings
                disabled={composerDisabled}
                effort={effort}
                model={model}
                models={models.data?.data ?? []}
                onEffortChange={setEffort}
                onModelChange={setModel}
              />
              <button
                aria-label={t("send")}
                className="btn btn-primary btn-square btn-sm w-16 min-w-16"
                disabled={composerDisabled || isProjectLoading || !canSubmit}
                title={t("send")}
                type="submit"
              >
                <PaperAirplaneIcon aria-hidden="true" className="size-4" />
              </button>
            </div>
          </div>
          {isFileDragOver && (
            <div
              aria-live="polite"
              className="pointer-events-none absolute inset-1 z-30 flex items-center justify-center rounded-box border-2 border-dashed border-primary bg-base-100/95 text-sm font-medium text-primary"
              role="status"
            >
              {tCommon("dropFilesHere")}
            </div>
          )}
          {error && (
            <p className="mt-2 text-sm text-error" role="alert">
              {formatErrorMessage(error)}
            </p>
          )}
        </form>
      </div>
      {showNewProjectDialog &&
        (renderProjectDialog ? (
          renderProjectDialog(() => setShowNewProjectDialog(false), setSelectedProjectId)
        ) : (
          <NewProjectDialog onClose={() => setShowNewProjectDialog(false)} onCreated={setSelectedProjectId} />
        ))}
    </div>
  );
}
