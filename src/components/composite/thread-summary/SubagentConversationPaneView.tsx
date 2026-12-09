import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { ChatActivityTimeline } from "@/components/composite/chats/ChatActivityTimeline";

type SubagentConversationPaneViewProps =
  | { state: "loading" }
  | { state: "error"; retrying: boolean; onRetry: () => void }
  | { state: "ready"; timeline: ComponentProps<typeof ChatActivityTimeline> };

export function SubagentConversationPaneView(props: SubagentConversationPaneViewProps) {
  const { t } = useTranslation("conversation");
  if (props.state === "loading") {
    return (
      <div className="flex h-full items-center justify-center text-sm text-base-content/60">
        {t("loadingSubagent")}
      </div>
    );
  }
  if (props.state === "error") {
    return (
      <div className="p-4">
        <div className="alert alert-error" role="alert">
          <span>{t("unableToLoadThisSubagent")}</span>
          <button className="btn btn-sm" disabled={props.retrying} onClick={props.onRetry} type="button">
            {props.retrying ? t("retrying") : t("retry")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="h-full min-h-full overflow-y-auto overscroll-contain" data-conversation-scroll="true">
      <ChatActivityTimeline {...props.timeline} />
    </div>
  );
}
