import { Cog6ToothIcon as Cog6ToothIconMini } from "@heroicons/react/20/solid";
import { Cog6ToothIcon as Cog6ToothIconMicro, FolderIcon, TrashIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { Trans, useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { formatErrorMessage } from "@/app/error-message";
import { useDeleteProject, useUpdateProject } from "@/app-server/hooks";
import { useNativeModalDialog } from "@/components/b-control/common/useNativeModalDialog";
import { ProjectIcon } from "@/components/a-element/projects/ProjectIcon";
import { ProjectMetadataFields } from "@/components/c-pattern/projects/ProjectMetadataFields";
import {
  DEFAULT_PROJECT_METADATA,
  type ProjectMetadata,
  parseProjectMetadata,
  projectColorClassName,
  projectMetadataToRecord,
} from "@/components/a-element/projects/project-metadata";
import type { v2 } from "@/protocol";

type ProjectHeaderProps = {
  projectId: string;
  details: v2.Project;
  showGitHubLink?: boolean;
};

export function ProjectHeader({ projectId, details, showGitHubLink = true }: ProjectHeaderProps) {
  const { t } = useTranslation("projects");
  const navigate = useNavigate();
  const updateProject = useUpdateProject();
  const deleteProject = useDeleteProject();
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editRoot, setEditRoot] = useState("");
  const [editMetadata, setEditMetadata] = useState<ProjectMetadata>(DEFAULT_PROJECT_METADATA);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [rootSelectionError, setRootSelectionError] = useState<string | null>(null);
  const editDialogRef = useNativeModalDialog(isEditDialogOpen);
  const deleteDialogRef = useNativeModalDialog(isDeleteDialogOpen);
  const projectMetadata = parseProjectMetadata(details.metadata);

  function handleOpenEditDialog() {
    setEditName(details.name);
    setEditRoot(details.roots[0]?.path ?? "");
    setEditMetadata(projectMetadata);
    setEditError(null);
    setRootSelectionError(null);
    setIsEditDialogOpen(true);
  }

  function handleCloseEditDialog() {
    setIsEditDialogOpen(false);
    setEditError(null);
    setRootSelectionError(null);
  }

  async function handleSelectRoot() {
    setRootSelectionError(null);
    try {
      const selected = await open({ directory: true, multiple: false, title: t("selectWorkspaceFolder") });
      if (typeof selected === "string") setEditRoot(selected);
    } catch (error) {
      setRootSelectionError(formatErrorMessage(error));
    }
  }

  function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = editName.trim();
    if (!name) return;

    setEditError(null);
    updateProject.mutate(
      {
        projectId,
        name,
        roots: editRoot.trim() ? [{ path: editRoot.trim() }, ...details.roots.slice(1)] : details.roots.slice(1),
        metadata: projectMetadataToRecord(editMetadata, details.metadata),
      },
      { onError: (error) => setEditError(formatErrorMessage(error)), onSuccess: handleCloseEditDialog },
    );
  }

  function handleCloseDeleteDialog() {
    setIsDeleteDialogOpen(false);
    setDeleteError(null);
  }

  function handleDeleteProject() {
    setDeleteError(null);
    deleteProject.mutate(
      { projectId },
      {
        onError: (error) => setDeleteError(formatErrorMessage(error)),
        onSuccess: () => navigate("/projects"),
      },
    );
  }

  return (
    <>
      <header className="flex w-full flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={`mt-1 flex size-11 shrink-0 items-center justify-center rounded-xl ${projectColorClassName(projectMetadata.color)}`}
          >
            <ProjectIcon aria-hidden="true" className="size-6" icon={projectMetadata.icon} />
          </span>
          <div className="min-w-0 flex-1">
            <Link className="link link-hover text-sm font-medium uppercase tracking-wide text-primary" to="/projects">
              {t("project")}
            </Link>
            <h1 className="min-w-0 text-3xl font-semibold">
              <Link className="link link-hover text-base-content" to={`/projects/${encodeURIComponent(projectId)}`}>
                {details.name}
              </Link>
            </h1>
            <p
              className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-base-200 px-2 py-1 text-xs text-base-content/70"
              role="status"
            >
              <FolderIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{details.roots[0]?.path ?? t("noWorkspaceRootConfigured")}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link className="btn btn-primary" to={`/?projectId=${encodeURIComponent(projectId)}`}>
            {t("newChat")}
          </Link>
          {showGitHubLink && (
            <Link className="btn btn-outline" to={`/projects/${encodeURIComponent(projectId)}/github`}>
              {t("githubIssuesAndPullRequests")}
            </Link>
          )}
          <button
            aria-label={t("editProject")}
            className="btn btn-outline btn-square"
            title={t("editProject")}
            type="button"
            onClick={handleOpenEditDialog}
          >
            <Cog6ToothIconMicro aria-hidden="true" className="size-4" />
          </button>
          <button
            aria-label={t("deleteProject")}
            className="btn btn-outline btn-error btn-square"
            title={t("deleteProject")}
            type="button"
            onClick={() => {
              setDeleteError(null);
              setIsDeleteDialogOpen(true);
            }}
          >
            <TrashIcon aria-hidden="true" className="size-4" />
          </button>
        </div>
      </header>
      {isEditDialogOpen && (
        <dialog
          aria-labelledby="edit-project-title"
          className="modal"
          ref={editDialogRef}
          onCancel={(event) => {
            event.preventDefault();
            handleCloseEditDialog();
          }}
        >
          {/* Keep popovers visible; modal-box defaults to overflow-y:auto. See https://github.com/saadeghi/daisyui/issues/3141 and https://github.com/saadeghi/daisyui/discussions/1812. */}
          <div className="modal-box w-full max-w-2xl overflow-visible px-5 py-7">
            <div className="mb-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Cog6ToothIconMini aria-hidden="true" className="size-5" />
                </div>
                <h2 className="font-semibold" id="edit-project-title">
                  {t("editProject")}
                </h2>
              </div>
              <button
                aria-label={t("closeEditProjectDialog")}
                className="btn btn-ghost btn-sm btn-square"
                type="button"
                onClick={handleCloseEditDialog}
              >
                <XMarkIcon aria-hidden="true" className="size-4" />
              </button>
            </div>
            <form className="grid w-full gap-3" onSubmit={handleEditSubmit}>
              <div className="form-control w-full">
                <input
                  aria-label={t("projectName")}
                  className="input input-bordered w-full"
                  onChange={(event) => setEditName(event.target.value)}
                  required
                  value={editName}
                />
              </div>
              <div className="form-control w-full">
                <div className="flex min-w-0 w-full gap-2">
                  <button
                    aria-label={
                      editRoot ? t("selectedWorkspaceFolder", { path: editRoot }) : t("selectWorkspaceFolder")
                    }
                    className="btn btn-outline min-h-11 min-w-0 flex-1 justify-start gap-2 overflow-hidden font-normal"
                    title={editRoot || t("selectWorkspaceFolder")}
                    type="button"
                    onClick={() => void handleSelectRoot()}
                  >
                    <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
                    <span
                      className={`min-w-0 flex-1 truncate text-left ${editRoot ? "font-mono text-xs" : "text-base-content/65"}`}
                    >
                      {editRoot || t("selectWorkspaceFolder")}
                    </span>
                  </button>
                  {editRoot && (
                    <button
                      aria-label={t("clearWorkspaceFolder")}
                      className="btn btn-ghost btn-square min-h-11 shrink-0 text-error hover:bg-error/10"
                      title={t("clearWorkspaceFolder")}
                      type="button"
                      onClick={() => {
                        setEditRoot("");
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
              <ProjectMetadataFields value={editMetadata} onChange={setEditMetadata} />
              <div className="flex justify-end">
                <button
                  aria-label={updateProject.isPending ? t("saving") : t("saveProject")}
                  className="btn btn-primary min-h-11 whitespace-nowrap"
                  disabled={updateProject.isPending}
                  type="submit"
                >
                  {updateProject.isPending ? t("saving") : t("saveProject")}
                </button>
              </div>
              {editError && (
                <p className="text-sm text-error" role="alert">
                  {t("updateError", { error: editError })}
                </p>
              )}
            </form>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button aria-label={t("closeEditProjectDialog")} type="button" onClick={handleCloseEditDialog}>
              {t("close")}
            </button>
          </form>
        </dialog>
      )}
      {isDeleteDialogOpen && (
        <dialog
          aria-labelledby="delete-project-title"
          className="modal"
          ref={deleteDialogRef}
          onCancel={(event) => {
            event.preventDefault();
            handleCloseDeleteDialog();
          }}
        >
          <div className="modal-box w-full max-w-lg px-5 py-7">
            <h2 className="text-lg font-semibold" id="delete-project-title">
              {t("deleteProjectTitle")}
            </h2>
            <p className="mt-3 text-sm text-base-content/70">
              <Trans
                t={t}
                i18nKey="deleteConfirmation"
                values={{ name: details.name }}
                components={{ projectName: <strong /> }}
              />
            </p>
            {deleteError && (
              <p className="mt-3 text-sm text-error" role="alert">
                {t("deleteError", { error: deleteError })}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button
                aria-label={t("cancel")}
                className="btn btn-ghost"
                type="button"
                onClick={handleCloseDeleteDialog}
              >
                {t("cancel")}
              </button>
              <button
                aria-label={deleteProject.isPending ? t("deleting") : t("deleteProject")}
                className="btn btn-error"
                disabled={deleteProject.isPending}
                type="button"
                onClick={handleDeleteProject}
              >
                {deleteProject.isPending ? t("deleting") : t("deleteProject")}
              </button>
            </div>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button aria-label={t("close")} type="button" onClick={handleCloseDeleteDialog}>
              {t("close")}
            </button>
          </form>
        </dialog>
      )}
    </>
  );
}
