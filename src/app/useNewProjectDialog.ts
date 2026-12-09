import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { formatErrorMessage } from "@/app/error-message";
import { useAppServerConnected, useCreateProject } from "@/app-server/hooks";
import {
  DEFAULT_PROJECT_METADATA,
  type ProjectMetadata,
  projectMetadataToRecord,
} from "@/components/a-element/projects/project-metadata";

function newIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

export function useNewProjectDialog({
  initialName = "",
  initialRoot = "",
  onClose,
  onCreated,
}: {
  initialName?: string;
  initialRoot?: string;
  onClose: () => void;
  onCreated?: (projectId: string) => void;
}) {
  const { t } = useTranslation("projects");

  const navigate = useNavigate();
  const canCreate = useAppServerConnected();
  const createProject = useCreateProject();
  const [name, setName] = useState(initialName);
  const [root, setRoot] = useState(initialRoot);
  const [metadata, setMetadata] = useState<ProjectMetadata>(DEFAULT_PROJECT_METADATA);
  const [nameValidationError, setNameValidationError] = useState(false);
  const [rootSelectionError, setRootSelectionError] = useState<string | null>(null);

  async function handleSelectRoot() {
    if (!canCreate) return;
    setRootSelectionError(null);
    if (import.meta.env.VITE_E2E === "1") {
      const e2eHooks = window.__RUXEX_E2E__;
      const selectedForE2E = e2eHooks?.selectedWorkspaceFolder;
      if (selectedForE2E) {
        e2eHooks.selectedWorkspaceFolder = undefined;
        setRoot(selectedForE2E);
        return;
      }
    }
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: t("selectWorkspaceFolder"),
      });
      if (typeof selected === "string") {
        setRoot(selected);
      }
    } catch (error) {
      setRootSelectionError(formatErrorMessage(error));
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate) return;
    const projectName = name.trim();
    if (!projectName) {
      setNameValidationError(true);
      return;
    }
    setNameValidationError(false);

    createProject.mutate(
      {
        name: projectName,
        roots: root.trim() ? [{ path: root.trim() }] : [],
        metadata: projectMetadataToRecord(metadata),
        idempotencyKey: newIdempotencyKey(),
      },
      {
        onSuccess: (data) => {
          onClose();
          if (onCreated) {
            onCreated(data.project.id);
          } else {
            navigate(`/projects/${data.project.id}`);
          }
        },
      },
    );
  }

  return {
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
    canCreate,
    isPending: createProject.isPending,
    isError: createProject.isError,
    error: createProject.error,
  };
}
