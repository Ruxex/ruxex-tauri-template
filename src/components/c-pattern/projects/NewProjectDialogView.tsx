import { PlusIcon as PlusIconMicro, FolderIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { useTranslation } from "react-i18next";
import { PlusIcon } from "@heroicons/react/20/solid";
import type { useNewProjectDialog } from "@/app/useNewProjectDialog";
import { formatErrorMessage } from "@/app/error-message";
import { DialogFooter } from "@/components/b-control/common/DialogParts";
import { DialogShell } from "@/components/b-control/common/DialogShell";
import { ProjectMetadataFields } from "./ProjectMetadataFields";

export function NewProjectDialogView({
  open,
  onClose,
  name,
  setName,
  root,
  setRoot,
  metadata,
  setMetadata,
  nameValidationError,
  setNameValidationError,
  rootSelectionError,
  setRootSelectionError,
  handleSelectRoot,
  handleSubmit,
  isPending,
  canCreate,
  isError,
  error,
}: ReturnType<typeof useNewProjectDialog> & { open: boolean; onClose: () => void }) {
  const { t } = useTranslation("projects");

  return (
    <DialogShell
      closeLabel={t("closeCreateProjectDialog")}
      icon={PlusIcon}
      onClose={onClose}
      open={open}
      title={t("createAProject")}
      titleId="new-project-title"
    >
      <form className="grid w-full gap-4" noValidate onSubmit={handleSubmit}>
        <fieldset className="grid min-w-0 gap-4 border-0 p-0" disabled={!canCreate || isPending}>
          <legend className="sr-only">{t("createAProject")}</legend>
          <div className="form-control w-full">
            <input
              aria-label={t("projectName")}
              aria-invalid={nameValidationError || undefined}
              className="input input-bordered w-full"
              id="new-project-name"
              onChange={(event) => {
                setName(event.target.value);
                if (event.target.value.trim()) {
                  setNameValidationError(false);
                }
              }}
              placeholder={t("projectName")}
              required
              value={name}
            />
            {nameValidationError && (
              <p className="mt-1 text-xs text-error" role="alert">
                {t("enterAProjectName")}
              </p>
            )}
          </div>

          <div className="form-control w-full">
            <div className="flex min-w-0 w-full gap-2">
              <button
                aria-label={root ? t("selectedWorkspaceFolder", { path: root }) : t("selectWorkspaceFolder")}
                className="btn min-h-11 min-w-0 flex-1 justify-start gap-2 overflow-hidden border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200"
                title={root || t("selectWorkspaceFolder")}
                type="button"
                onClick={() => void handleSelectRoot()}
              >
                <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
                <span
                  className={`min-w-0 flex-1 truncate text-left ${root ? "font-mono text-xs" : "text-base-content/65"}`}
                >
                  {root || t("selectWorkspaceFolder")}
                </span>
              </button>
              {root && (
                <button
                  aria-label={t("clearWorkspaceFolder")}
                  className="btn btn-ghost btn-square min-h-11 shrink-0 text-error hover:bg-error/10"
                  title={t("clearWorkspaceFolder")}
                  type="button"
                  onClick={() => {
                    setRoot("");
                    setRootSelectionError(null);
                  }}
                >
                  <XMarkIcon aria-hidden="true" className="size-4" />
                </button>
              )}
            </div>
            {rootSelectionError && (
              <p className="mt-1 text-xs text-error" role="alert">
                {t("selectFolderError", { error: rootSelectionError })}
              </p>
            )}
          </div>

          <ProjectMetadataFields value={metadata} onChange={setMetadata} />

          <DialogFooter>
            <button
              aria-label={t("createProject")}
              className="btn btn-primary min-h-11 whitespace-nowrap"
              disabled={!canCreate || isPending}
              type="submit"
            >
              <PlusIconMicro aria-hidden="true" className="size-4" />
              {isPending ? t("creating") : t("createProject")}
            </button>
          </DialogFooter>
        </fieldset>
        {isError && (
          <p className="text-sm text-error" role="alert">
            {t("createError", {
              error: formatErrorMessage(error),
            })}
          </p>
        )}
      </form>
    </DialogShell>
  );
}
