import { save } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatErrorMessage } from "@/app/error-message";
import { type ArtifactPreviewData, openArtifact, previewArtifact, saveArtifact } from "@/platform/native";

export type ArtifactActions = {
  open: (path: string) => Promise<void>;
  save: (path: string, preview: ArtifactPreviewData) => Promise<void>;
};

export function useArtifactPreview(
  path: string,
  loadPreview: (path: string) => Promise<ArtifactPreviewData> = previewArtifact,
  actions?: ArtifactActions,
) {
  const { t } = useTranslation("conversation");
  const [preview, setPreview] = useState<ArtifactPreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setPreview(null);
    setError(null);
    setSaveError(null);
    void loadPreview(path)
      .then((nextPreview) => {
        if (active) setPreview(nextPreview);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : formatErrorMessage(reason));
        }
      });
    return () => {
      active = false;
    };
  }, [loadPreview, path]);

  const handleSave = async () => {
    if (!preview) return;
    setSaveError(null);
    if (actions) {
      try {
        await actions.save(path, preview);
      } catch (reason: unknown) {
        setSaveError(reason instanceof Error ? reason.message : formatErrorMessage(reason));
      }
      return;
    }
    const destination = await save({
      defaultPath: path,
      filters: [
        {
          name: t("artifactLabel", { format: preview.format.toUpperCase() }),
          extensions: [preview.format],
        },
      ],
    });
    if (!destination) return;
    try {
      await saveArtifact(path, destination);
    } catch (reason: unknown) {
      setSaveError(reason instanceof Error ? reason.message : formatErrorMessage(reason));
    }
  };
  function handleOpen() {
    return actions ? actions.open(path) : openArtifact(path);
  }
  return { preview, error, saveError, handleSave, handleOpen };
}
