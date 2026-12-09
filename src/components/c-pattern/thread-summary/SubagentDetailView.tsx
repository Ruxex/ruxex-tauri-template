import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { useTranslation } from "react-i18next";
import { ConversationItem } from "@/components/c-pattern/conversation/ConversationItem";
import type { ConversationViewItem } from "@/components/c-pattern/conversation/conversation-model";

type SubagentDetailViewProps = { onBack: () => void } & (
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; name: string | null | undefined; items: ConversationViewItem[] }
);

export function SubagentDetailView(props: SubagentDetailViewProps) {
  const { t } = useTranslation("conversation");
  return (
    <section aria-label={t("subagentDetail")} className="space-y-4">
      <button
        aria-label={t("backToSubagents")}
        className="btn btn-ghost btn-sm gap-1"
        onClick={props.onBack}
        type="button"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4" />
        {t("back")}
      </button>
      {props.state === "loading" ? (
        <p className="text-sm text-base-content/60">{t("loadingSubagent")}</p>
      ) : props.state === "error" ? (
        <p className="alert alert-error" role="alert">
          {t("unableToLoadThisSubagent")}
        </p>
      ) : (
        <>
          <h3 className="text-lg font-semibold">{props.name ?? t("subagent")}</h3>
          <div className="space-y-3">
            {props.items.map((item) => (
              <ConversationItem item={item} key={`${item.turnId}:${item.id}`} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
