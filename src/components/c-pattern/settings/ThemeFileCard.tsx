import { ArrowDownTrayIcon, CheckIcon, TrashIcon } from "@heroicons/react/16/solid";
import { ExclamationTriangleIcon } from "@heroicons/react/20/solid";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { UiCustomTheme, UiTheme } from "@/app/ui-preferences";
import { createUiThemeFile, getSelectedUiCustomTheme, parseUiThemeFile } from "@/app/ui-preferences";
import { DialogFooter } from "@/components/b-control/common/DialogParts";
import { DialogShell } from "@/components/b-control/common/DialogShell";
import themePreviewHtml from "@/theme-preview.html?raw";

export function ThemeFileControls({
  mode,
  customThemes,
  onDelete,
  onImport,
  theme,
}: {
  mode: "light" | "dark";
  customThemes: Record<string, UiCustomTheme>;
  onDelete: (name: string) => void;
  onImport: (theme: UiCustomTheme) => void;
  theme: UiTheme;
}) {
  const { t } = useTranslation("settings");
  const inputRef = useRef<HTMLInputElement>(null);
  const downloadFeedbackTimerRef = useRef<number | null>(null);
  const [error, setError] = useState(false);
  const [imported, setImported] = useState(false);
  const [downloadedFile, setDownloadedFile] = useState<"theme" | "preview" | null>(null);
  const [pendingTheme, setPendingTheme] = useState<UiCustomTheme | null>(null);
  const [pendingDeleteName, setPendingDeleteName] = useState<string | null>(null);
  const activeCustomTheme = getSelectedUiCustomTheme(theme);

  useEffect(
    () => () => {
      if (downloadFeedbackTimerRef.current !== null) {
        window.clearTimeout(downloadFeedbackTimerRef.current);
      }
    },
    [],
  );

  const showDownloadFeedback = (file: "theme" | "preview") => {
    setDownloadedFile(file);
    if (downloadFeedbackTimerRef.current !== null) {
      window.clearTimeout(downloadFeedbackTimerRef.current);
    }
    downloadFeedbackTimerRef.current = window.setTimeout(() => {
      setDownloadedFile(null);
      downloadFeedbackTimerRef.current = null;
    }, 1600);
  };

  const downloadTheme = () => {
    const themeFile = createUiThemeFile(theme, mode);
    downloadBlob(`${JSON.stringify(themeFile, null, 2)}\n`, `${toFilename(themeFile.name)}.json`, "application/json");
    showDownloadFeedback("theme");
  };

  const downloadPreview = () => {
    downloadBlob(themePreviewHtml, "ruxex-theme-preview.html", "text/html");
    showDownloadFeedback("preview");
  };

  const downloadBlob = (contents: string, filename: string, type: string) => {
    const blob = new Blob([contents], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const importTheme = async (file: File | undefined) => {
    setError(false);
    setImported(false);
    if (!file) return;
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      setError(true);
      return;
    }
    const customTheme = parseUiThemeFile(raw);
    if (!customTheme) {
      setError(true);
      return;
    }
    if (Object.hasOwn(customThemes, customTheme.name)) {
      setPendingTheme(customTheme);
      return;
    }
    onImport(customTheme);
    setImported(true);
  };

  return (
    <div className="border-t border-base-300">
      <div className="grid gap-3 px-5 py-4 text-sm">
        {activeCustomTheme && (
          <div className="flex min-w-0 items-center justify-between gap-3">
            <span className="min-w-0 truncate font-medium">{activeCustomTheme.name}</span>
            <button
              aria-label={t("settings:deleteCustomThemeAction", { name: activeCustomTheme.name })}
              className="btn btn-square shrink-0 border border-base-300 bg-base-100 text-error hover:border-error/60"
              onClick={() => setPendingDeleteName(activeCustomTheme.name)}
              title={t("settings:deleteCustomThemeAction", { name: activeCustomTheme.name })}
              type="button"
            >
              <TrashIcon aria-hidden="true" className="size-4" />
            </button>
          </div>
        )}
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 font-medium">{t("settings:downloadThemeJson")}</span>
          <button
            aria-label={t("settings:downloadThemeJson")}
            className={`btn btn-square shrink-0 border ${downloadedFile === "theme" ? "border-success bg-success text-success-content" : "border-base-300 bg-base-100 hover:border-primary/60"}`}
            onClick={downloadTheme}
            title={t("settings:downloadThemeJson")}
            type="button"
          >
            {downloadedFile === "theme" ? (
              <CheckIcon aria-hidden="true" className="size-4" />
            ) : (
              <ArrowDownTrayIcon aria-hidden="true" className="size-4" />
            )}
          </button>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 font-medium">{t("settings:downloadThemePreviewHtml")}</span>
          <button
            aria-label={t("settings:downloadThemePreviewHtml")}
            className={`btn btn-square shrink-0 border ${downloadedFile === "preview" ? "border-success bg-success text-success-content" : "border-base-300 bg-base-100 hover:border-primary/60"}`}
            onClick={downloadPreview}
            title={t("settings:downloadThemePreviewHtml")}
            type="button"
          >
            {downloadedFile === "preview" ? (
              <CheckIcon aria-hidden="true" className="size-4" />
            ) : (
              <ArrowDownTrayIcon aria-hidden="true" className="size-4" />
            )}
          </button>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 font-medium" id="settings-upload-theme-label">
            {t("settings:uploadThemeJson")}
          </span>
          <button
            aria-describedby="settings-upload-theme-label"
            className="btn shrink-0 border border-base-300 bg-base-100 hover:border-primary/60"
            onClick={() => inputRef.current?.click()}
            type="button"
          >
            {t("settings:chooseThemeFile")}
          </button>
          <input
            accept="application/json,.json"
            aria-hidden="true"
            className="sr-only"
            ref={inputRef}
            tabIndex={-1}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              void importTheme(file);
              event.currentTarget.value = "";
            }}
            type="file"
          />
        </div>
        {error && (
          <p className="text-error" role="alert">
            {t("settings:invalidThemeJson")}
          </p>
        )}
        {imported && (
          <p className="text-success" role="status">
            {t("settings:themeImported")}
          </p>
        )}
        <span aria-live="polite" className="sr-only" role="status">
          {downloadedFile ? t("settings:downloadStarted") : ""}
        </span>
      </div>
      <DialogShell
        icon={ExclamationTriangleIcon}
        onClose={() => setPendingTheme(null)}
        open={pendingTheme !== null}
        title={t("settings:replaceCustomThemeTitle")}
      >
        <p className="-mt-2 text-sm text-base-content/70">
          {t("settings:customThemeReplacement", { name: pendingTheme?.name ?? "" })}
        </p>
        <DialogFooter>
          <button className="btn btn-ghost" onClick={() => setPendingTheme(null)} type="button">
            {t("settings:cancel")}
          </button>
          <button
            className="btn btn-error"
            onClick={() => {
              if (!pendingTheme) return;
              onImport(pendingTheme);
              setPendingTheme(null);
              setImported(true);
            }}
            type="button"
          >
            {t("settings:replaceCustomThemeAction")}
          </button>
        </DialogFooter>
      </DialogShell>
      <DialogShell
        icon={ExclamationTriangleIcon}
        onClose={() => setPendingDeleteName(null)}
        open={pendingDeleteName !== null}
        title={t("settings:deleteCustomThemeTitle")}
      >
        <p className="-mt-2 text-sm text-base-content/70">
          {t("settings:deleteCustomThemePrompt", { name: pendingDeleteName ?? "" })}
        </p>
        <DialogFooter>
          <button className="btn btn-ghost" onClick={() => setPendingDeleteName(null)} type="button">
            {t("settings:cancel")}
          </button>
          <button
            className="btn btn-error"
            onClick={() => {
              if (!pendingDeleteName) return;
              onDelete(pendingDeleteName);
              setPendingDeleteName(null);
            }}
            type="button"
          >
            {t("settings:deleteCustomThemeConfirm")}
          </button>
        </DialogFooter>
      </DialogShell>
    </div>
  );
}

function toFilename(value: string): string {
  return (
    value
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "theme"
  );
}
