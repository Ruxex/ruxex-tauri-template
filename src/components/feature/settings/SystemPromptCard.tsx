import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";

import { readSystemPrompt, updateSystemPrompt } from "@/platform/native";
import { SettingsPanel } from "./SettingsPanel";
import defaultSystemPrompt from "./default-system-prompt.md?raw";

const DEFAULT_SYSTEM_PROMPT = defaultSystemPrompt;

export function SystemPromptCard({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const { t } = useTranslation("settings");
  const [prompt, setPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [savedPrompt, setSavedPrompt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState<"saved" | "loadError" | "saveError" | null>(null);

  useEffect(() => {
    let active = true;
    const loadPrompt = typeof readSystemPrompt === "function" ? readSystemPrompt() : Promise.resolve("");
    void loadPrompt
      .then((value) => {
        if (!active) return;
        setPrompt(value.trim() ? value : DEFAULT_SYSTEM_PROMPT);
        setSavedPrompt(value);
      })
      .catch(() => {
        if (active) setStatus("loadError");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function save() {
    setIsSaving(true);
    setStatus(null);
    try {
      if (typeof updateSystemPrompt !== "function") {
        throw new Error("System prompt settings are unavailable.");
      }
      await updateSystemPrompt(prompt);
      setSavedPrompt(prompt);
      setStatus("saved");
    } catch {
      setStatus("saveError");
    } finally {
      setIsSaving(false);
    }
  }

  function resetToDefault() {
    setPrompt(DEFAULT_SYSTEM_PROMPT);
    setStatus(null);
  }

  return (
    <SettingsPanel headingLevel={headingLevel} icon={ChatBubbleLeftRightIcon} title={t("settings:systemPrompt")}>
      <div className="space-y-3 p-5">
        <textarea
          aria-label={t("settings:systemPrompt")}
          className="textarea textarea-bordered min-h-40 w-full resize-y font-mono text-sm"
          id="settings-system-prompt"
          maxLength={32_768}
          name="system-prompt"
          disabled={isLoading || isSaving}
          onChange={(event) => {
            setPrompt(event.target.value);
            setStatus(null);
          }}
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
