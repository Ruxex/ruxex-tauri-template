import { ArrowPathIcon, CommandLineIcon } from "@heroicons/react/20/solid";
import { QuestionMarkCircleIcon } from "@heroicons/react/16/solid";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatErrorMessage } from "@/app/error-message";
import { githubApi, type GitHubCliPathInfo } from "@/platform/github";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";

export function GitHubCliPathCard() {
  const { t } = useTranslation("settings");
  const helpId = useId();
  const [info, setInfo] = useState<GitHubCliPathInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isReloading, setIsReloading] = useState(false);
  const [requestError, setRequestError] = useState<unknown>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [isHelpDismissed, setIsHelpDismissed] = useState(false);

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => githubApi.cliPath())
      .then((result) => {
        if (active) setInfo(result);
      })
      .catch((error: unknown) => {
        if (active) setRequestError(error);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function reloadPath() {
    setIsReloading(true);
    setRequestError(null);
    try {
      setInfo(await githubApi.reloadCliPath());
    } catch (error) {
      setRequestError(error);
    } finally {
      setIsReloading(false);
    }
  }

  const errorMessage = requestError
    ? formatErrorMessage(requestError)
    : info?.error
      ? t("settings:githubCliPathReloadFailed", { error: info.error })
      : null;

  return (
    <SettingsPanel
      action={
        <button
          aria-label={t("settings:reloadGitHubCliPath")}
          className="btn btn-ghost btn-sm btn-square"
          disabled={isLoading || isReloading}
          type="button"
          onClick={() => void reloadPath()}
        >
          {isLoading || isReloading ? (
            <span aria-hidden="true" className="loading loading-spinner loading-xs" />
          ) : (
            <ArrowPathIcon aria-hidden="true" className="size-4" />
          )}
        </button>
      }
      icon={CommandLineIcon}
      title={t("settings:githubCliPath")}
      titleAddon={
        <button
          aria-controls={helpId}
          aria-describedby={helpId}
          aria-expanded={isHelpOpen}
          aria-label={t("settings:githubCliPathHelpLabel")}
          className="btn btn-ghost btn-xs btn-circle relative size-6 min-h-6 shrink-0 p-0 text-base-content/70 hover:text-primary"
          onBlur={(event) => {
            if (!event.currentTarget.matches(":hover")) {
              setIsHelpOpen(false);
              setIsHelpDismissed(false);
            }
          }}
          onClick={() => {
            setIsHelpOpen(true);
            setIsHelpDismissed(false);
          }}
          onFocus={() => {
            if (!isHelpDismissed) setIsHelpOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && isHelpOpen) {
              event.preventDefault();
              event.stopPropagation();
              setIsHelpOpen(false);
              setIsHelpDismissed(true);
            }
          }}
          onMouseEnter={() => {
            if (!isHelpDismissed) setIsHelpOpen(true);
          }}
          onMouseLeave={() => {
            setIsHelpOpen(false);
            setIsHelpDismissed(false);
          }}
          type="button"
        >
          <QuestionMarkCircleIcon aria-hidden="true" className="size-4" />
          <span
            className={`absolute left-full top-1/2 z-50 ml-2 w-64 max-w-[calc(100vw_-_2rem)] -translate-y-1/2 rounded-box border border-base-300 bg-base-200 px-3 py-2 text-sm font-normal leading-snug text-base-content shadow-lg ${isHelpOpen ? "visible opacity-100" : "invisible opacity-0"}`}
            id={helpId}
            role="tooltip"
          >
            {t("settings:githubCliPathDescription")}
          </span>
        </button>
      }
      headingLevel={3}
    >
      <div className="px-5 py-4">
        <textarea
          aria-busy={isLoading || isReloading}
          className="textarea textarea-bordered min-h-24 w-full resize-y font-mono text-xs leading-relaxed"
          id="settings-github-cli-path"
          readOnly
          rows={4}
          spellCheck={false}
          value={info?.path ?? ""}
        />
      </div>
      {(isLoading || isReloading) && (
        <p className="px-5 pb-4 text-sm text-base-content/60">{t("settings:loadingGitHubCliPath")}</p>
      )}
      {errorMessage && (
        <p className="px-5 pb-4 text-sm text-error" role="status" aria-live="polite">
          {errorMessage}
        </p>
      )}
    </SettingsPanel>
  );
}
