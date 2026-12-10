import { useTranslation } from "react-i18next";
import type { useArtifactPreview } from "@/app/useArtifactPreview";
import { LoadingRegion } from "@/components/a-element/common/AsyncState";
import { ArtifactViewer } from "./ArtifactViewer";

export function ArtifactPreviewView({
  preview,
  error,
  saveError,
  handleSave,
  handleOpen,
}: ReturnType<typeof useArtifactPreview>) {
  const { t } = useTranslation("conversation");

  if (error) {
    return (
      <p aria-label={t("artifactPreviewError")} className="my-3 text-sm text-error" role="alert">
        {error}
      </p>
    );
  }

  if (!preview) {
    return <LoadingRegion label={t("loadingArtifactPreview")} />;
  }

  const diagnostics = preview.diagnostics ?? [];
  const pages = preview.pages ?? [];

  return (
    <figure className="my-3 overflow-auto rounded-box border border-base-300 bg-base-200 p-2">
      <ArtifactViewer preview={preview} />
      <button
        aria-label={t("openArtifactFile")}
        className="btn btn-xs btn-outline mt-2"
        onClick={() => void handleOpen()}
        type="button"
      >
        {t("openFile")}
      </button>
      <button
        aria-label={t("saveACopyOfTheArtifact")}
        className="btn btn-xs btn-outline mt-2 ml-2"
        onClick={() => void handleSave()}
        type="button"
      >
        {t("saveACopy")}
      </button>
      {saveError && (
        <p className="mt-2 text-xs text-error" role="alert">
          {saveError}
        </p>
      )}
      <figcaption className="px-2 py-1 text-xs text-base-content/60">
        {preview.format === "xlsx"
          ? t("spreadsheetCaption", {
              count: preview.sheets,
              rows: preview.rows,
              columns: preview.columns,
            })
          : preview.format === "pptx"
            ? t("presentationCaption", {
                count: preview.sheets,
                lines: preview.rows,
              })
            : preview.format === "pdf"
              ? t("pdfCaption", {
                  count: pages.length,
                  bytes: preview.byteSize,
                })
              : t("documentCaption", { count: preview.rows })}
        {diagnostics.length > 0 && <span className="ml-2">{t("diagnosticCount", { count: diagnostics.length })}</span>}
      </figcaption>
    </figure>
  );
}
