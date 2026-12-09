import { PhotoIcon } from "@heroicons/react/24/outline";
import { useTranslation } from "react-i18next";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";

export function WorkbenchBackgroundCardView({
  imagePath,
  busy,
  canSelect,
  error,
  selectImage,
  removeImage,
}: {
  imagePath: string | null;
  busy: boolean;
  canSelect: boolean;
  error: string | null;
  selectImage: () => void;
  removeImage: () => void;
}) {
  const { t } = useTranslation("settings");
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
              disabled={busy || !canSelect}
              type="button"
              onClick={selectImage}
            >
              {busy ? t("settings:loadingBackgroundImage") : t("settings:chooseImage")}
            </button>
            {imagePath && (
              <button className="btn btn-ghost btn-sm" disabled={busy} type="button" onClick={removeImage}>
                {t("settings:removeImage")}
              </button>
            )}
          </div>
        </div>
        {!canSelect && <p className="text-xs text-base-content/60">{t("settings:backgroundImageDesktopOnly")}</p>}
        {error && (
          <p className="text-sm text-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </SettingsPanel>
  );
}
