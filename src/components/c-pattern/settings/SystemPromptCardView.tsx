import { useTranslation } from "react-i18next";
import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import type { useSystemPrompt } from "@/app/useSystemPrompt";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";
import { DEFAULT_SYSTEM_PROMPT } from "./system-prompt-default";

export function SystemPromptCardView({
  headingLevel = 2,
  idPrefix = "",
  prompt,
  savedPrompt,
  isLoading,
  isSaving,
  status,
  save,
  resetToDefault,
  changePrompt,
}: ReturnType<typeof useSystemPrompt> & { headingLevel?: 2 | 3; idPrefix?: string }) {
  const { t } = useTranslation("settings");

  return (
    <SettingsPanel headingLevel={headingLevel} icon={ChatBubbleLeftRightIcon} title={t("settings:systemPrompt")}>
      <div className="space-y-3 p-5">
        <textarea
          aria-label={t("settings:systemPrompt")}
          className="textarea textarea-bordered min-h-40 w-full resize-y font-mono text-sm"
          id={`${idPrefix}settings-system-prompt`}
          maxLength={32_768}
          name="system-prompt"
          disabled={isLoading || isSaving}
          onChange={(event) => changePrompt(event.target.value)}
          spellCheck={false}
          value={prompt}
        />
        <div className="flex items-center justify-end gap-3 px-5">
          {status && (
            <span aria-live="polite" className={`text-sm ${status.endsWith("Error") ? "text-error" : "text-success"}`}>
              {t(`settings:systemPrompt${status[0].toUpperCase()}${status.slice(1)}`)}
            </span>
          )}
          <button
            className="btn btn-ghost btn-sm"
            disabled={
              isLoading || isSaving || (prompt === DEFAULT_SYSTEM_PROMPT && savedPrompt === DEFAULT_SYSTEM_PROMPT)
            }
            onClick={resetToDefault}
            type="button"
          >
            {t("settings:systemPromptResetToDefault")}
          </button>
          <button
            aria-label={t("settings:systemPromptSaveAction")}
            className="btn btn-primary btn-sm"
            disabled={isLoading || isSaving || prompt === savedPrompt}
            onClick={() => void save()}
            type="button"
          >
            {isSaving ? t("settings:saving") : t("settings:save")}
          </button>
        </div>
      </div>
    </SettingsPanel>
  );
}
