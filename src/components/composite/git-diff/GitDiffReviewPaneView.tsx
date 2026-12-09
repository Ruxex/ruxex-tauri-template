import { ArrowPathIcon } from "@heroicons/react/24/outline";
import type { CodeViewItem } from "@pierre/diffs";
import { CodeView } from "@pierre/diffs/react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import type { GitDiffFile } from "@/platform/git-diff";

type GitDiffReviewPaneViewProps = {
  data: GitDiffFile[] | undefined;
  isLoading: boolean;
  isError: boolean;
  isOpen: boolean;
  isRefreshing: boolean;
  items: CodeViewItem<undefined>[];
  patchStatusByPath: ReadonlyMap<string, { isLoading: boolean; isError: boolean }>;
  diffOptions: ComponentProps<typeof CodeView>["options"];
  onRefresh: () => void;
  onToggle: (path: string) => void;
};

export function GitDiffReviewPaneView({
  data,
  isLoading,
  isError,
  isOpen,
  isRefreshing,
  items,
  patchStatusByPath,
  diffOptions,
  onRefresh,
  onToggle,
}: GitDiffReviewPaneViewProps) {
  const { t } = useTranslation("capabilities");
  const files = data ?? [];
  const fileByPath = new Map(files.map((file) => [file.path, file]));
  return (
    <section aria-label={t("codeChanges")} className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-base-300 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("codeChanges")}</h2>
          <div className="flex min-w-0 items-center gap-2">
            {data && (
              <span className="truncate text-xs text-base-content/60">
                {t("diffFileCount", { count: files.length })}
                <span className="ml-2 font-medium text-success">+{sum(files, "added")}</span>
                <span className="ml-1 font-medium text-error">−{sum(files, "deleted")}</span>
              </span>
            )}
            <button
              aria-label={t("refreshDiff")}
              className="btn btn-ghost btn-sm btn-square shrink-0"
              disabled={!isOpen || isRefreshing}
              onClick={() => void onRefresh()}
              title={t("refreshDiff")}
              type="button"
            >
              <ArrowPathIcon aria-hidden="true" className={`size-4 ${isRefreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </header>

      {isLoading && (
        <div className="flex flex-1 items-center justify-center text-sm text-base-content/60" role="status">
          {t("loadingDiff")}
        </div>
      )}
      {isError && (
        <div className="p-4 text-sm text-error" role="alert">
          {t("unableToLoadGitDiff")}
        </div>
      )}
      {data?.length === 0 && (
        <div className="flex flex-1 items-center justify-center text-sm text-base-content/60">{t("noChanges")}</div>
      )}
      {data && data.length > 0 && (
        <CodeView
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          items={items}
          renderCustomHeader={(item) => {
            const file = fileByPath.get(item.id);
            if (!file) return null;
            const patchQuery = patchStatusByPath.get(file.path);
            const headerContent = (
              <>
                {!file.binary && (
                  <span aria-hidden="true" className="w-3 text-base-content/60">
                    {item.collapsed ? "›" : "⌄"}
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate font-mono" title={file.path}>
                  {file.path}
                </span>
                <span className="shrink-0 text-base-content/50">{statusLabel(file)}</span>
                {patchQuery?.isLoading && (
                  <span className="shrink-0 text-base-content/60" role="status">
                    {t("loadingDiff")}
                  </span>
                )}
                {patchQuery?.isError && (
                  <span className="shrink-0 text-error" role="alert">
                    {t("unableToLoadGitDiff")}
                  </span>
                )}
                {file.binary ? (
                  <span className="shrink-0 text-base-content/50">{t("binary")}</span>
                ) : (
                  <span className="shrink-0 tabular-nums">
                    <span className="text-success">+{file.added}</span>
                    <span className="ml-1 text-error">−{file.deleted}</span>
                  </span>
                )}
              </>
            );
            const headerClassName =
              "flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-xs hover:bg-base-200";
            if (file.binary) {
              return <div className={headerClassName}>{headerContent}</div>;
            }
            return (
              <button
                aria-expanded={!item.collapsed}
                aria-label={t(item.collapsed ? "expandFile" : "collapseFile", {
                  path: file.path,
                })}
                className={headerClassName}
                onClick={() => onToggle(file.path)}
                type="button"
              >
                {headerContent}
              </button>
            );
          }}
          options={diffOptions}
        />
      )}
    </section>
  );
}

function sum(files: GitDiffFile[], key: "added" | "deleted") {
  return files.reduce((total, file) => total + file[key], 0);
}

function statusLabel(file: GitDiffFile) {
  switch (file.status) {
    case "added":
      return "A";
    case "deleted":
      return "D";
    case "typeChanged":
      return "T";
    default:
      return "M";
  }
}
