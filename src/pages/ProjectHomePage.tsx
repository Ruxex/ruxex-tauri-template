import { MagnifyingGlassIcon } from "@heroicons/react/16/solid";
import { useTranslation } from "react-i18next";
import { ChatBubbleLeftRightIcon } from "@heroicons/react/24/outline";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { useArchiveThread, useProject, useProjectThreads } from "@/app-server/hooks";
import { EmptyState, ErrorState, LoadingRegion } from "@/components/a-element/common/AsyncState";
import { PageContainer } from "@/components/a-element/layout/PageContainer";
import { ChatTable } from "@/components/c-pattern/chats/ChatTable";
import { ProjectHeader } from "@/pages/ProjectHeader";
import type { v2 } from "@/protocol";

type ProjectChatSortKey = NonNullable<v2.ThreadListParams["sortKey"]>;

export function ProjectHomePage() {
  const { t } = useTranslation("projects");

  const PROJECT_CHAT_SORT_OPTIONS: {
    label: string;
    value: ProjectChatSortKey;
  }[] = [
    { label: t("mostRecentlyActive"), value: "recency_at" },
    { label: t("recentlyUpdated"), value: "updated_at" },
    { label: t("newestFirst"), value: "created_at" },
  ];

  const { projectId = "" } = useParams<{ projectId: string }>();
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState("");
  const [sortKey, setSortKey] = useState<ProjectChatSortKey>("recency_at");

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearchTerm(searchTerm), 300);
    return () => window.clearTimeout(timeout);
  }, [searchTerm]);

  const trimmedSearchTerm = debouncedSearchTerm.trim();
  const isSearchPending = searchTerm.trim() !== trimmedSearchTerm;
  const project = useProject(projectId);
  const threads = useProjectThreads(projectId, {
    searchTerm: trimmedSearchTerm || undefined,
    sortKey,
    sortDirection: "desc",
  });
  const archiveThread = useArchiveThread();

  if (project.isLoading) {
    return <LoadingRegion spacing="roomy" />;
  }
  if (project.isError || !project.data) {
    return (
      <ErrorState
        action={
          <button
            className="btn btn-sm"
            disabled={project.isFetching}
            onClick={() => void project.refetch()}
            type="button"
          >
            {project.isFetching ? t("retrying") : t("retry")}
          </button>
        }
      >
        {t("unableToLoadThisProject")}
      </ErrorState>
    );
  }

  const details = project.data.project;

  return (
    <PageContainer>
      <ProjectHeader projectId={projectId} details={details} />
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-end gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap justify-end gap-2">
            <label className="input input-bordered input-sm flex min-w-48 flex-1 items-center gap-2 sm:max-w-72">
              <MagnifyingGlassIcon aria-hidden="true" className="size-4 shrink-0" />
              <input
                aria-label={t("searchProjectChats")}
                className="min-w-0 grow bg-transparent outline-none"
                placeholder={t("searchProjectChats")}
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
              />
            </label>
            <label className="select select-bordered select-sm min-w-48">
              <span className="sr-only">{t("sortProjectChats")}</span>
              <select
                aria-label={t("sortProjectChats")}
                value={sortKey}
                onChange={(event) => setSortKey(event.target.value as ProjectChatSortKey)}
              >
                {PROJECT_CHAT_SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {(threads.isLoading || isSearchPending) && <LoadingRegion size="sm" />}
        {!isSearchPending && threads.isError && (
          <ErrorState
            action={
              <button
                className="btn btn-sm"
                disabled={threads.isFetching}
                onClick={() => void threads.refetch()}
                type="button"
              >
                {threads.isFetching ? t("retrying") : t("retry")}
              </button>
            }
          >
            {t("unableToLoadProjectChats")}
          </ErrorState>
        )}
        {!threads.isLoading && !isSearchPending && !threads.isFetching && !threads.data?.data.length && (
          <EmptyState
            action={
              trimmedSearchTerm ? (
                <button className="btn btn-sm btn-ghost" type="button" onClick={() => setSearchTerm("")}>
                  {t("clearSearch")}
                </button>
              ) : (
                <Link className="btn btn-sm btn-primary" to={`/?projectId=${encodeURIComponent(projectId)}`}>
                  {t("newChat")}
                </Link>
              )
            }
            description={
              trimmedSearchTerm ? t("tryADifferentTitle") : t("startANewChatToKeepWorkForThisProjectTogether")
            }
            icon={ChatBubbleLeftRightIcon}
            title={trimmedSearchTerm ? t("noMatchingChatsInThisProject") : t("noChatsInThisProjectYet")}
          />
        )}
        {threads.data?.data.length ? (
          <ChatTable
            isArchiving={archiveThread.isPending}
            onArchive={(threadId) => void archiveThread.mutateAsync({ threadId })}
            threads={threads.data.data}
          />
        ) : null}
      </div>
    </PageContainer>
  );
}
