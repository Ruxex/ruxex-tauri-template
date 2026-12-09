import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, ErrorState } from "@/components/a-element/common/AsyncState";
import { ChatListItem } from "@/components/b-control/chats/ChatListItem";

type ThreadListViewProps = {
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  isEmpty: boolean;
  onRetry: () => void;
  children?: ReactNode;
};

export function ThreadListView({ isLoading, isError, isFetching, isEmpty, onRetry, children }: ThreadListViewProps) {
  const { t } = useTranslation("navigation");
  if (isLoading) return <span className="loading loading-spinner loading-sm" />;
  if (isError)
    return (
      <ErrorState
        compact
        action={
          <button className="btn btn-xs" disabled={isFetching} onClick={onRetry} type="button">
            {isFetching ? t("navigation:retrying") : t("navigation:retry")}
          </button>
        }
      >
        {t("navigation:unableToLoadChats")}
      </ErrorState>
    );
  if (isEmpty)
    return (
      <EmptyState
        compact
        description={t("navigation:emptyChatsHint")}
        icon={ChatBubbleLeftRightIcon}
        title={t("navigation:noChatsYet")}
      />
    );
  return <ul className="menu w-full gap-0 p-0">{children}</ul>;
}

export function ThreadListRowView(props: ComponentProps<typeof ChatListItem>) {
  return (
    <li>
      <ChatListItem {...props} />
    </li>
  );
}
