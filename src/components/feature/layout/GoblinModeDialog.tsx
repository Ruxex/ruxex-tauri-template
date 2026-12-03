import { ExclamationTriangleIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { useNativeModalDialog } from "@/components/base/common/useNativeModalDialog";

type GoblinModeError = "goblinModeSaveFailed" | null;

export function GoblinModeDialog({
  enabled,
  error,
  forceFullAccess,
  isUpdating,
  onClose,
  onConfirm,
}: {
  enabled: boolean;
  error: GoblinModeError;
  forceFullAccess: boolean;
  isUpdating: boolean;
  onClose: () => void;
  onConfirm: (enabled: boolean) => void;
}) {
  const { t } = useTranslation(["navigation", "common"]);
  const dialogRef = useNativeModalDialog();

  return (
    <dialog
      aria-labelledby="goblin-mode-dialog-title"
      className="modal"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialogRef}
    >
      <div className="modal-box w-full max-w-lg px-5 py-7">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img
              alt=""
              aria-hidden="true"
              className="size-8 shrink-0"
              height={32}
              src={enabled ? "/branding/goblin-mode-on.svg" : "/branding/goblin-mode-on-gray.svg"}
              width={32}
            />
            <h2 className="font-semibold" id="goblin-mode-dialog-title">
              {t(enabled ? "goblinModeDisableTitle" : "goblinModeEnableTitle")}
            </h2>
          </div>
          <button
            aria-label={t("common:closeDialog")}
            className="btn btn-ghost btn-sm btn-square"
            disabled={isUpdating}
            onClick={onClose}
            type="button"
          >
            <XMarkIcon aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          <p>{t("goblinModeDescription")}</p>
          {!enabled && forceFullAccess && (
            <section
              aria-labelledby="goblin-mode-warning-title"
              className="rounded-box border border-warning/30 bg-warning/5 p-4"
            >
              <h3 className="flex items-center gap-2 font-semibold text-warning" id="goblin-mode-warning-title">
                <ExclamationTriangleIcon aria-hidden="true" className="size-4 shrink-0" />
                {t("goblinModeWarningTitle")}
              </h3>
              <p className="mt-2 text-base-content/80">{t("goblinModeWarning")}</p>
            </section>
          )}
          <p className="text-base-content/70">{t("goblinModeNewChatsOnly")}</p>
          <Link className="link link-primary inline-block" onClick={onClose} to="/settings/goblin">
            {t("goblinModeSettingsLink")}
          </Link>
          {error && (
            <p className="text-error" role="alert">
              {t(error)}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button className="btn btn-ghost" disabled={isUpdating} onClick={onClose} type="button">
            {t("common:cancel")}
          </button>
          <button
            className={enabled ? "btn btn-primary" : "btn btn-warning"}
            disabled={isUpdating}
            onClick={() => onConfirm(!enabled)}
            type="button"
          >
            {t(isUpdating ? "goblinModeSaving" : enabled ? "goblinModeDisable" : "goblinModeEnable")}
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button aria-label={t("common:closeDialog")} type="button" onClick={onClose}>
          {t("common:close")}
        </button>
      </form>
    </dialog>
  );
}
