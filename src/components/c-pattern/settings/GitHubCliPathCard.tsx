import { ArrowPathIcon, CommandLineIcon } from "@heroicons/react/20/solid";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { formatErrorMessage } from "@/app/error-message";
import { githubApi, type GitHubCliPathInfo } from "@/platform/github";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";

export function GitHubCliPathCard() {
  const { t } = useTranslation("settings");
  const [info, setInfo] = useState<GitHubCliPathInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isReloading, setIsReloading] = useState(false);
  const [requestError, setRequestError] = useState<unknown>(null);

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
      headingLevel={3}
    >
      <div className="px-5 py-4">
        <label className="mb-2 block text-sm font-medium" htmlFor="settings-github-cli-path">
          {t("settings:githubCliPathLabel")}
        </label>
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
