import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { PhotoIcon } from "@heroicons/react/24/outline";
import { useTranslation } from "react-i18next";

import { isTauri } from "@tauri-apps/api/core";
import { readImageFile } from "@/platform/native";
import { SettingsPanel } from "./SettingsPanel";

export function WorkbenchBackgroundCard({
  imagePath,
  onImagePathChange,
}: {
  imagePath: string | null;
  onImagePathChange: (path: string | null) => void;
}) {
  const { t } = useTranslation("settings");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setError(null);
    if (imagePath) {
      void readImageFile(imagePath).catch(() => {
        if (active) setError(t("settings:workbenchBackgroundUnavailable"));
      });
    }
    return () => {
      active = false;
    };
  }, [imagePath, t]);

  async function selectImage() {
    if (!isTauri()) return;
    setBusy(true);
    setError(null);
    try {
      const selected = await openDialog({
        multiple: false,
        title: t("settings:selectBackgroundImage"),
        filters: [{ name: t("settings:imageFiles"), extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
      });
      if (typeof selected !== "string") return;
      await readImageFile(selected);
      onImagePathChange(selected);
    } catch {
      setError(t("settings:workbenchBackgroundSelectError"));
    } finally {
      setBusy(false);
    }
  }

  const imageName = imagePath?.split(/[\\/]/).pop();

  return (
    <SettingsPanel icon={PhotoIcon} title={t("settings:workbenchBackground")}>
      <div className="space-y-3 px-5 py-4 text-sm">
        <p className="text-base-content/70">{t("settings:workbenchBackgroundDescription")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1 truncate text-base-content/80" title={imageName ?? undefined}>
            {imageName ?? t("settings:noBackgroundImage")}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              className="btn btn-primary btn-sm"
              disabled={busy || !isTauri()}
              type="button"
              onClick={selectImage}
            >
              {busy ? t("settings:loadingBackgroundImage") : t("settings:chooseImage")}
            </button>
            {imagePath && (
              <button
                className="btn btn-ghost btn-sm"
                disabled={busy}
                type="button"
                onClick={() => {
                  setError(null);
                  onImagePathChange(null);
                }}
              >
                {t("settings:removeImage")}
              </button>
            )}
          </div>
        </div>
        {!isTauri() && <p className="text-xs text-base-content/60">{t("settings:backgroundImageDesktopOnly")}</p>}
        {error && (
          <p className="text-sm text-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </SettingsPanel>
  );
}
