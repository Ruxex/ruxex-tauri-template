import { useTranslation } from "react-i18next";
import {
  ArrowPathIcon,
  ArrowUturnRightIcon,
  PaperAirplaneIcon,
  QueueListIcon,
  StopIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useBranding } from "@/app/branding-context";
import { formatErrorMessage } from "@/app/error-message";
import type { PendingServerRequest } from "@/app-server/event-reducer";
import { useAccount, useCollaborationModes, useModelList } from "@/app-server/hooks";
import type { v2 } from "@/protocol";
import { buildChatUserInputResponse } from "@/components/c-pattern/approvals/approval-model";
import { useChatAttachments } from "@/components/b-control/conversation/useChatAttachments";
import { useComposerFileDrop } from "@/components/b-control/conversation/useComposerFileDrop";
import { getFileMentionTokenKey } from "../../b-control/conversation/file-mention";
import { ComposerOptions, type PermissionMode } from "../../b-control/conversation/ComposerOptions";
import { PermissionMenu } from "../../b-control/conversation/PermissionMenu";
import { SubmissionModeMenu } from "../../b-control/conversation/SubmissionModeMenu";
import { ComposerSettings } from "../../b-control/conversation/ComposerSettings";
import { ComposerTextInput } from "./ComposerTextInput";
import { FileMentionPalette, type FileMentionPaletteHandle } from "./FileMentionPalette";
import { useFileMentionSearch } from "./useFileMentionSearch";
import type { ComposerInputContext } from "../../b-control/conversation/ComposerMessageInput";
import { planCollaborationMode } from "./collaboration-model";
import {
  readPreferredActiveSubmissionMode,
  savePreferredActiveSubmissionMode,
  SUBMISSION_MODE_PREFERENCE_KEY,
  type ActiveSubmissionMode,
  type SubmissionMode,
} from "../../b-control/conversation/composer-model";
import {
  buildComposerSubmission,
  isComposerSubmitShortcut,
  permissionModeSettings,
} from "../../b-control/conversation/composer-model";
import { buildUserTextInput } from "./conversation-model";
import { SelectedComposerSkill } from "./SelectedComposerSkill";
import { SlashCommandPalette, type SlashCommandPaletteHandle } from "./SlashCommandPalette";
import type { SlashCommandId, SlashCommandToken } from "../../b-control/conversation/slash-command";
import { type ComposerActions, useComposerActions } from "./useComposerActions";
import { useComposerPermission } from "./useComposerPermission";
import { useComposerSelection } from "./useComposerSelection";
import { useComposerSkills } from "./useComposerSkills";

type ComposerProps = {
  threadId: string;
  activeTurnId: string | null;
  model?: string | null;
  reasoningEffort?: string | null;
  initialMessage?: string;
  onMessageSent?: () => void;
  pendingUserInputRequests?: PendingServerRequest[];
  onResolveUserInput?: (requestId: string | number, result: unknown) => Promise<void>;
  actions?: ComposerActions;
  cwd?: string | null;
  appServerConnected?: boolean;
};

export function Composer(props: ComposerProps) {
  if (props.actions) return <ComposerView {...props} actions={props.actions} />;
  return <ConnectedComposer {...props} />;
}

function ConnectedComposer(props: ComposerProps) {
  const actions = useComposerActions(props.threadId);
  return <ComposerView {...props} actions={actions} />;
}

function ComposerView({
  threadId,
  cwd,
  activeTurnId,
  model: initialModel = null,
  reasoningEffort: initialEffort = null,
  initialMessage,
  onMessageSent,
  pendingUserInputRequests = [],
  onResolveUserInput,
  actions,
  appServerConnected = true,
}: ComposerProps & { actions: ComposerActions }) {
  const { t } = useTranslation("conversation");

  const branding = useBranding();
  const account = useAccount();
  const loginRequired = account.data?.authStatus === "unauthenticated";
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<ActiveSubmissionMode>(readPreferredActiveSubmissionMode);
  const [goalMode, setGoalMode] = useState(false);
  const [planMode, setPlanMode] = useState(false);
  const [selectedSkill, setSelectedSkill] = useState<Pick<v2.SkillMetadata, "name" | "path" | "interface"> | null>(
    null,
  );
  const [inputRequestError, setInputRequestError] = useState<string | null>(null);
  const [attachmentSubmissionError, setAttachmentSubmissionError] = useState<string | null>(null);
  const editorRef = useRef<HTMLElement>(null);
  const slashPaletteRef = useRef<SlashCommandPaletteHandle>(null);
  const fileMentionPaletteRef = useRef<FileMentionPaletteHandle>(null);
  const removeSlashTokenRef = useRef<(() => void) | null>(null);
  const dismissedFileMentionKeyRef = useRef<string | null>(null);
  const [slashCommandInput, setSlashCommandInput] = useState<SlashCommandToken | null>(null);
  const [fileMentionContext, setFileMentionContext] = useState<Extract<ComposerInputContext, { kind: "file" }> | null>(
    null,
  );
  const { attachments, attachmentError, addFiles, chooseFiles, removeFile, resetAttachments, prepareInputs } =
    useChatAttachments();
  const composerRef = useRef<HTMLFormElement>(null);
  const isFileDragOver = useComposerFileDrop(composerRef, addFiles);
  const { t: tCommon } = useTranslation("common");
  const models = useModelList();
  const { skills, visibleSkills } = useComposerSkills();
  const collaborationModes = useCollaborationModes();
  const { effort, model, setEffort, setModel } = useComposerSelection(
    models.data?.data ?? [],
    initialModel,
    initialEffort,
  );
  const { permissionMode, setPermissionMode, isGoblinThread, isGoblinMarkerLoading } = useComposerPermission(threadId);
  const planModeRequest = planCollaborationMode(collaborationModes.data?.data ?? [], model, effort);
  const { isPending } = actions;
  const pendingInputRequest = pendingUserInputRequests.length === 1 ? pendingUserInputRequests[0] : null;
  const pendingInputParams = pendingInputRequest?.request.params as
    | { questions?: Array<{ question: string; isSecret?: boolean }> }
    | undefined;
  const pendingInputQuestions = pendingInputParams?.questions ?? [];
  const canAnswerFromComposer =
    pendingUserInputRequests.length === 1 &&
    pendingInputQuestions.length === 1 &&
    typeof onResolveUserInput === "function" &&
    !pendingInputQuestions[0]?.isSecret;
  const inputRequestBlockReason = pendingUserInputRequests.length
    ? pendingUserInputRequests.length !== 1 || pendingInputQuestions.length !== 1
      ? t("answerEachQuestionInTheRequestCardAboveBeforeSendingAnotherMessage")
      : pendingInputQuestions[0]?.isSecret
        ? t("useThePrivateAnswerFieldInTheRequestCardAbove")
        : attachments.length > 0
          ? t("removeTheAttachmentToAnswerThisRequest")
          : !onResolveUserInput
            ? t("answerTheRequestCardAboveBeforeSendingAnotherMessage")
            : null
    : null;
  const composerInputBlocked =
    pendingUserInputRequests.length > 0 && (!canAnswerFromComposer || Boolean(inputRequestBlockReason));
  const composerDisabled = isPending || composerInputBlocked || loginRequired || !appServerConnected;
  const showSlashCommands = slashCommandInput !== null && !goalMode;
  const showFileMentions = fileMentionContext !== null && !goalMode;
  const fileMentionMode = !cwd ? "unavailable" : fileMentionContext?.token.query ? "results" : "hint";
  const showFileMentionOptions = showFileMentions && fileMentionMode === "results";
  const fileSearch = useFileMentionSearch(cwd ?? null, fileMentionContext?.token.query ?? null);
  const submissionMode = activeTurnId ? mode : "send";

  function handleSubmissionModeChange(nextMode: SubmissionMode) {
    if (nextMode === "send") return;
    setMode(nextMode);
    savePreferredActiveSubmissionMode(nextMode);
  }

  const setInputContext = useCallback(
    (input: ComposerInputContext | null) => {
      const slashInput = input?.kind === "slash" ? input : null;
      let fileInput = input?.kind === "file" ? input : null;
      if (!fileInput) {
        dismissedFileMentionKeyRef.current = null;
      } else {
        const tokenKey = getFileMentionTokenKey(fileInput.token);
        if (dismissedFileMentionKeyRef.current === tokenKey) fileInput = null;
        else dismissedFileMentionKeyRef.current = null;
      }
      setSlashCommandInput(slashInput?.token ?? null);
      setFileMentionContext(fileInput);
      removeSlashTokenRef.current = slashInput?.removeToken ?? null;
      if (!editorRef.current) return;
      const fileInputHasOptions = Boolean(fileInput?.token.query && cwd);
      if ((!slashInput && !fileInputHasOptions) || goalMode) {
        editorRef.current.removeAttribute("role");
        editorRef.current.removeAttribute("aria-haspopup");
        editorRef.current.removeAttribute("aria-autocomplete");
        editorRef.current.removeAttribute("aria-expanded");
        editorRef.current.removeAttribute("aria-controls");
        editorRef.current.removeAttribute("aria-activedescendant");
        return;
      }
      editorRef.current.setAttribute("role", "combobox");
      editorRef.current.setAttribute("aria-haspopup", "listbox");
      editorRef.current.setAttribute("aria-autocomplete", "list");
      editorRef.current.setAttribute("aria-expanded", "true");
      editorRef.current.setAttribute(
        "aria-controls",
        fileInputHasOptions ? "file-mention-palette" : "slash-command-palette",
      );
    },
    [cwd, goalMode],
  );

  const closeSlashPalette = useCallback(() => {
    setInputContext(null);
  }, [setInputContext]);

  const dismissFileMentionPalette = useCallback(() => {
    const dismissedKey = fileMentionContext ? getFileMentionTokenKey(fileMentionContext.token) : null;
    setInputContext(null);
    dismissedFileMentionKeyRef.current = dismissedKey;
    editorRef.current?.focus();
  }, [fileMentionContext, setInputContext]);

  const handleFileMentionSelect = useCallback(
    (file: { path: string }) => {
      fileMentionContext?.insertMention(file.path);
      setInputContext(null);
      editorRef.current?.focus();
    },
    [fileMentionContext, setInputContext],
  );

  const handleActiveOptionChange = useCallback((id: string | null) => {
    if (id) editorRef.current?.setAttribute("aria-activedescendant", id);
    else editorRef.current?.removeAttribute("aria-activedescendant");
  }, []);

  useEffect(() => {
    if (initialMessage !== undefined) {
      setMessage(initialMessage);
    }
  }, [initialMessage]);

  useEffect(() => {
    const syncPreferredMode = (event: StorageEvent) => {
      if (
        event.storageArea !== window.localStorage ||
        (event.key !== SUBMISSION_MODE_PREFERENCE_KEY && event.key !== null)
      )
        return;
      setMode(readPreferredActiveSubmissionMode());
    };
    window.addEventListener("storage", syncPreferredMode);
    return () => window.removeEventListener("storage", syncPreferredMode);
  }, []);

  const SubmitIcon = isPending
    ? ArrowPathIcon
    : pendingUserInputRequests.length > 0
      ? PaperAirplaneIcon
      : submissionMode === "queue"
        ? QueueListIcon
        : submissionMode === "steer"
          ? ArrowUturnRightIcon
          : PaperAirplaneIcon;

  function handleModelChange(value: string) {
    setModel(value);
    void actions.updateSettings({ threadId, model: value || null }).catch(() => undefined);
  }

  function handleEffortChange(value: string) {
    setEffort(value);
    void actions.updateSettings({ threadId, effort: value || null }).catch(() => undefined);
  }

  function handlePermissionChange(value: PermissionMode) {
    setPermissionMode(value);
    void actions.updateSettings({ threadId, ...permissionModeSettings(value) }).catch(() => undefined);
  }

  function handlePlanModeChange() {
    setPlanMode((value) => !value);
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

  async function handleSlashCommandSelect(command: SlashCommandId) {
    if (command === "goal") {
      removeSlashTokenRef.current?.();
      setGoalMode(true);
      closeSlashPalette();
      return;
    }

    try {
      if (command === "archive") {
        await actions.archive();
      } else {
        await actions.compact();
      }
      setMessage("");
      closeSlashPalette();
      editorRef.current?.focus();
    } catch {
      // Mutation state renders the error below the composer.
    }
  }

  function handleSlashSkillSelect(skill: v2.SkillMetadata) {
    removeSlashTokenRef.current?.();
    setSelectedSkill({
      name: skill.name,
      path: skill.path,
      interface: skill.interface,
    });
    closeSlashPalette();
    editorRef.current?.focus();
  }

  useEffect(() => {
    if (!showSlashCommands && !showFileMentions) return;
    const isPaletteOrEditorTarget = (target: EventTarget | null) =>
      target instanceof Node &&
      (editorRef.current?.contains(target) ||
        (target instanceof Element &&
          target.closest("[data-slash-command-palette='true'], [data-file-mention-palette='true']")));
    const handlePointerDown = (event: PointerEvent) => {
      if (isPaletteOrEditorTarget(event.target)) return;
      closeSlashPalette();
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (isPaletteOrEditorTarget(event.target)) return;
      closeSlashPalette();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [closeSlashPalette, showSlashCommands, showFileMentions]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (goalMode && attachments.length > 0) {
      setAttachmentSubmissionError(tCommon("removeAttachmentsToSetGoal"));
      return;
    }
    setAttachmentSubmissionError(null);
    const text = message.trim();
    if ((!text && attachments.length === 0) || composerDisabled || (goalMode && !text)) {
      return;
    }
    if (pendingInputRequest && onResolveUserInput) {
      const result = buildChatUserInputResponse(pendingInputRequest.request, text);
      if (!result) return;
      try {
        await onResolveUserInput(pendingInputRequest.requestId, result);
        setMessage("");
        setGoalMode(false);
        setSelectedSkill(null);
        resetAttachments();
        setInputRequestError(null);
      } catch (error) {
        setInputRequestError(formatErrorMessage(error));
      }
      return;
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
    if (text) {
      input.push(buildUserTextInput(text));
    }
    try {
      if (goalMode) {
        const submission = buildComposerSubmission({
          threadId,
          input,
          mode: submissionMode,
          activeTurnId,
          model,
          effort,
          planMode,
          collaborationMode: planModeRequest,
          goal: text,
        });
        if (submission?.kind !== "goal") return;
        await actions.submit(submission);
        setMessage("");
        setGoalMode(false);
        editorRef.current?.focus();
        resetAttachments();
        return;
      }
      const preparedAttachments = await prepareInputs(cwd);
      if (text || preparedAttachments.attachedFilePaths.length > 0) {
        const attachmentLines = preparedAttachments.attachedFilePaths.map((path) => `Attached File: ${path}`);
        const userText = [...attachmentLines, ...(text ? [text] : [])].join("\n");
        const textInputIndex = selectedSkill ? 1 : 0;
        const existingTextInput = input[textInputIndex];
        if (existingTextInput?.type === "text") existingTextInput.text = userText;
        else input.push(buildUserTextInput(userText));
      }
      if (preparedAttachments.imageInputs.length)
        input.splice(selectedSkill ? 1 : 0, 0, ...preparedAttachments.imageInputs);
      const submission = buildComposerSubmission({
        threadId,
        input,
        mode: submissionMode,
        activeTurnId,
        model,
        effort,
        planMode,
        collaborationMode: planModeRequest,
      });
      if (!submission) return;
      await actions.submit(submission);
      setMessage("");
      setSelectedSkill(null);
      resetAttachments();
      onMessageSent?.();
    } catch {
      // Mutation state renders the error below the composer.
    }
  }

  return (
    <div>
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
          unavailableMessage={t("fileSearchUnavailable")}
        />
      )}
      {showSlashCommands && (
        <SlashCommandPalette
          disabled={composerDisabled}
          id="slash-command-palette"
          key={slashCommandInput.query}
          onActiveOptionChange={handleActiveOptionChange}
          onDismiss={closeSlashPalette}
          onSelectSkill={handleSlashSkillSelect}
          onSelect={(command) => void handleSlashCommandSelect(command)}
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
        {loginRequired ? (
          <div className="flex min-h-24 items-center justify-center px-3">
            <Link className="link link-primary" to="/settings/account">
              {t("signInToStartChatting")}
            </Link>
          </div>
        ) : (
          <ComposerTextInput
            attachments={attachments}
            disabled={composerDisabled}
            onChange={setMessage}
            onEditorReady={(element) => {
              editorRef.current = element;
              if (showSlashCommands || showFileMentionOptions) {
                element.setAttribute("role", "combobox");
                element.setAttribute("aria-haspopup", "listbox");
                element.setAttribute("aria-autocomplete", "list");
                element.setAttribute("aria-expanded", "true");
                element.setAttribute(
                  "aria-controls",
                  showFileMentionOptions ? "file-mention-palette" : "slash-command-palette",
                );
              }
            }}
            onInputContext={setInputContext}
            onKeyDown={handleMessageKeyDown}
            onRemoveAttachment={removeFile}
            placeholder={
              pendingUserInputRequests.length > 0
                ? canAnswerFromComposer
                  ? t("answerTheQuestionAbove")
                  : t("answerTheQuestionsInTheRequestCardAbove")
                : branding
                  ? t("askNamedAssistant", { name: branding.assistantName })
                  : t("askAssistant")
            }
            value={message}
          />
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ComposerOptions
              disabled={composerDisabled}
              goalMode={goalMode}
              onGoalModeChange={() => {
                setGoalMode((value) => !value);
                setSelectedSkill(null);
              }}
              onPlanModeChange={handlePlanModeChange}
              planModeDisabled={!planModeRequest}
              onAttach={() => void chooseFiles()}
              planMode={planMode}
            />
            {selectedSkill && <SelectedComposerSkill onRemove={() => setSelectedSkill(null)} skill={selectedSkill} />}
            <PermissionMenu
              disabled={composerDisabled || isGoblinMarkerLoading}
              locked={isGoblinThread}
              mode={permissionMode}
              onModeChange={handlePermissionChange}
            />
            {planMode && (
              <span aria-label={t("planModeActive")} className="badge badge-secondary badge-sm gap-1" role="status">
                <button
                  aria-label={t("disablePlanMode")}
                  className="btn btn-ghost btn-circle btn-xs size-4 min-h-4 p-0 text-secondary-content hover:bg-secondary-content/10"
                  onClick={handlePlanModeChange}
                  type="button"
                >
                  <XMarkIcon aria-hidden="true" className="size-3" />
                </button>
                {t("plan")}
              </span>
            )}
            {goalMode && (
              <span aria-label={t("goalModeActive")} className="badge badge-primary badge-sm gap-1" role="status">
                <button
                  aria-label={t("disableGoalMode")}
                  className="btn btn-ghost btn-circle btn-xs size-4 min-h-4 p-0 text-primary-content hover:bg-primary-content/10"
                  onClick={() => setGoalMode(false)}
                  type="button"
                >
                  <XMarkIcon aria-hidden="true" className="size-3" />
                </button>
                {t("goal")}
              </span>
            )}
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <ComposerSettings
              disabled={composerDisabled}
              effort={effort}
              model={model}
              models={models.data?.data ?? []}
              onEffortChange={handleEffortChange}
              onModelChange={handleModelChange}
            />
            {activeTurnId && (
              <button
                aria-label={t("stop")}
                className="btn btn-error btn-sm btn-outline btn-square"
                title={t("stop")}
                type="button"
                onClick={() => void actions.interrupt(activeTurnId)}
                disabled={isPending}
              >
                <StopIcon aria-hidden="true" className="size-4" />
              </button>
            )}
            <div className="join">
              <button
                aria-label={
                  pendingUserInputRequests.length > 0
                    ? canAnswerFromComposer
                      ? t("submitAnswer")
                      : t("answerRequestAbove")
                    : isPending
                      ? t("working")
                      : submissionMode === "queue"
                        ? t("queue")
                        : submissionMode === "steer"
                          ? t("steer")
                          : t("send")
                }
                className="btn btn-primary btn-sm btn-square w-16 min-w-16 join-item"
                type="submit"
                disabled={composerDisabled || (!message.trim() && attachments.length === 0)}
              >
                <SubmitIcon aria-hidden="true" className={`size-4 ${isPending ? "animate-spin" : ""}`} />
              </button>
              {activeTurnId && pendingUserInputRequests.length === 0 && (
                <SubmissionModeMenu
                  activeTurnId={activeTurnId}
                  disabled={composerDisabled}
                  mode={mode}
                  onModeChange={handleSubmissionModeChange}
                />
              )}
            </div>
          </div>
        </div>
        {pendingUserInputRequests.length > 0 && (
          <p className="mt-2 text-sm text-base-content/70" role="status">
            {inputRequestBlockReason ?? t("sendingHereWillAnswerThePendingQuestion")}
          </p>
        )}
        {isFileDragOver && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-1 z-30 flex items-center justify-center rounded-box border-2 border-dashed border-primary bg-base-100/95 text-sm font-medium text-primary"
            role="status"
          >
            {tCommon("dropFilesHere")}
          </div>
        )}
        {(attachmentSubmissionError || attachmentError || actions.error || inputRequestError) && (
          <p className="mt-2 text-sm text-error">
            {attachmentSubmissionError || attachmentError || inputRequestError || formatErrorMessage(actions.error)}
          </p>
        )}
      </form>
    </div>
  );
}
