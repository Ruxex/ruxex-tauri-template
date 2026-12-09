import { useTranslation } from "react-i18next";
import { ChevronDownIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";

type ConversationWorkspaceViewProps = {
  hasMinimap: boolean;
  minimap: ReactNode;
  alerts: ReactNode;
  timeline: ReactNode;
  goal: ReactNode;
  queue: ReactNode;
  composer: ReactNode;
  summary: ReactNode;
  isAtBottom: boolean;
  onScrollToBottom: () => void;
};

export function ConversationWorkspaceView({
  hasMinimap,
  minimap,
  alerts,
  timeline,
  goal,
  queue,
  composer,
  summary,
  isAtBottom,
  onScrollToBottom,
}: ConversationWorkspaceViewProps) {
  const { t } = useTranslation("chats");
  return (
    <div
      className="chat-workspace mx-auto grid min-h-full w-full justify-center gap-4 px-4 pt-4 sm:px-6 sm:pt-6"
      data-has-minimap={hasMinimap}
      data-testid="chat-workspace"
    >
      {hasMinimap && minimap}
      <div className="chat-main-column flex w-full min-w-0 max-w-[53rem] justify-self-center self-stretch flex-col gap-4">
        {alerts}
        {timeline}
        <div className="relative sticky bottom-0 z-10 mt-auto shrink-0 bg-base-200 pt-3 pb-2">
          <div className="pointer-events-none absolute inset-x-0 bottom-full mb-2 flex justify-center">
            <button
              aria-hidden={isAtBottom}
              aria-label={t("scrollToLatest")}
              className={`btn btn-circle btn-sm pointer-events-auto border border-base-300 bg-base-100 text-base-content shadow-lg transition-[opacity,translate] duration-150 ease-out motion-reduce:transition-opacity motion-reduce:duration-100 motion-reduce:translate-y-0 ${
                isAtBottom ? "pointer-events-none translate-y-2 opacity-0" : "translate-y-0 opacity-100"
              }`}
              disabled={isAtBottom}
              onClick={onScrollToBottom}
              tabIndex={isAtBottom ? -1 : 0}
              title={t("scrollToLatest")}
              type="button"
            >
              <ChevronDownIcon aria-hidden="true" className="size-4" />
            </button>
          </div>
          {goal}
          {queue}
          {composer}
        </div>
      </div>
      {summary}
    </div>
  );
}

type ConversationWorkspaceStateProps =
  | { state: "loading" }
  | { state: "error"; retrying: boolean; onRetry: () => void };

export function ConversationWorkspaceState(props: ConversationWorkspaceStateProps) {
  const { t } = useTranslation("conversation");
  if (props.state === "loading") {
    return (
      <div className="flex min-h-full items-center justify-center">
        <span aria-label={t("common:states.loading")} className="loading loading-spinner loading-lg" role="status" />
      </div>
    );
  }
  return (
    <div
      aria-busy={props.retrying}
      className="alert alert-error flex flex-wrap items-center justify-between gap-3"
      role="alert"
    >
      <p>{t("unableToLoadThisConversationCheckYourConnectionAndTryAgain")}</p>
      <button className="btn btn-sm" disabled={props.retrying} onClick={props.onRetry} type="button">
        {props.retrying ? t("retrying") : t("retry")}
      </button>
    </div>
  );
}
