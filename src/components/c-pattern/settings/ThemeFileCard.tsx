import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownTrayIcon, ExclamationTriangleIcon, SwatchIcon } from "@heroicons/react/24/outline";

import type { UiCustomTheme, UiTheme } from "@/app/ui-preferences";
import { createUiThemeFile, parseUiThemeFile } from "@/app/ui-preferences";
import { DialogFooter } from "@/components/b-control/common/DialogParts";
import { DialogShell } from "@/components/b-control/common/DialogShell";
import { SettingsPanel } from "@/components/a-element/settings/SettingsPanel";
import themePreviewHtml from "@/theme-preview.html?raw";

export function ThemeFileCard({
  mode,
  onImport,
  theme,
}: {
  mode: "light" | "dark";
  onImport: (theme: UiCustomTheme) => void;
  theme: UiTheme;
}) {
  const { t } = useTranslation("settings");
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(false);
  const [imported, setImported] = useState(false);
  const [fileName, setFileName] = useState("");
  const [pendingTheme, setPendingTheme] = useState<UiCustomTheme | null>(null);

  const downloadTheme = () => {
    const themeFile = createUiThemeFile(theme, mode);
    downloadBlob(`${JSON.stringify(themeFile, null, 2)}\n`, `${toFilename(themeFile.name)}.json`, "application/json");
  };

  const downloadPreview = () => {
    downloadBlob(themePreviewHtml, "ruxex-theme-preview.html", "text/html");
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
    if (theme.custom) {
      setPendingTheme(customTheme);
      return;
    }
    onImport(customTheme);
    setImported(true);
  };

  return (
    <SettingsPanel icon={SwatchIcon} title={t("settings:themeFiles")}>
      <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
        <button className="btn btn-outline justify-start" onClick={downloadTheme} type="button">
          <ArrowDownTrayIcon aria-hidden="true" className="size-4" />
          {t("settings:downloadThemeJson")}
        </button>
        <button className="btn btn-outline justify-start" onClick={downloadPreview} type="button">
          <ArrowDownTrayIcon aria-hidden="true" className="size-4" />
          {t("settings:downloadThemePreviewHtml")}
        </button>
        <div className="grid gap-1 text-sm font-medium">
          <span id="settings-upload-theme-label">{t("settings:uploadThemeJson")}</span>
          {theme.custom && (
            <span className="text-xs font-normal text-base-content/60">{t("settings:customThemeReplacement")}</span>
          )}
          <div className="flex min-w-0 items-center gap-3">
            <button
              aria-describedby="settings-upload-theme-label"
              className="btn btn-outline shrink-0"
              onClick={() => inputRef.current?.click()}
              type="button"
            >
              {t("settings:chooseThemeFile")}
            </button>
            <span className="min-w-0 truncate text-xs font-normal text-base-content/60">
              {fileName || t("settings:noThemeFile")}
            </span>
          </div>
          <input
            accept="application/json,.json"
            aria-hidden="true"
            className="sr-only"
            ref={inputRef}
            tabIndex={-1}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              setFileName(file?.name ?? "");
              void importTheme(file);
              event.currentTarget.value = "";
            }}
            type="file"
          />
        </div>
        {error && (
          <p className="text-sm text-error sm:col-span-2" role="alert">
            {t("settings:invalidThemeJson")}
          </p>
        )}
        {imported && (
          <p className="text-sm text-success sm:col-span-2" role="status">
            {t("settings:themeImported")}
          </p>
        )}
      </div>
      <DialogShell
        icon={ExclamationTriangleIcon}
        onClose={() => setPendingTheme(null)}
        open={pendingTheme !== null}
        title={t("settings:replaceCustomThemeTitle")}
      >
        <p className="-mt-2 text-sm text-base-content/70">{t("settings:customThemeReplacement")}</p>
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
    </SettingsPanel>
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
