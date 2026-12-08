import { useTranslation } from "react-i18next";
import type { useVisualizeFrame } from "@/app/useVisualizeFrame";
import type { VisualizeReference } from "./visualize-reference";

export function VisualizeFrameView({
  reference,
  state,
}: {
  reference: VisualizeReference;
  state: ReturnType<typeof useVisualizeFrame>;
}) {
  const { t } = useTranslation("common");

  if (state.status === "loading") {
    return <p className="py-4 text-sm text-base-content/60">{t("visualizationLoading")}</p>;
  }

  if (state.status === "error") {
    return (
      <p className="alert alert-error" role="alert">
        {t(state.message)}
      </p>
    );
  }

  return (
    <iframe
      className={`h-96 w-full border-0 ${reference.mode === "wide" ? "max-w-[1024px]" : "max-w-[736px]"}`}
      sandbox="allow-scripts"
      srcDoc={state.srcDoc}
      title={t("visualizationTitle")}
    />
  );
}
