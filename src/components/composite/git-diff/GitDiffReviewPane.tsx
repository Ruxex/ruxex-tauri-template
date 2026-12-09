import type { CodeViewItem } from "@pierre/diffs";
import { parsePatchFiles } from "@pierre/diffs";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { getUiThemePresetMode, useUiPreferences } from "@/app/ui-preferences";
import {
  gitDiffFilePatchQueryKey,
  gitDiffFilePatchQueryOptions,
  gitDiffSummaryQueryKey,
  useGitDiffDetails,
} from "@/platform/git-diff";

import { GitDiffReviewPaneView } from "./GitDiffReviewPaneView";

export type GitDiffReviewTarget = {
  threadId: string;
  workspace: string;
  selectedPath?: string;
};

type FileDisclosure = { collapsed: boolean; version: number };

export function GitDiffReviewPane({ target, isOpen }: { target: GitDiffReviewTarget; isOpen: boolean }) {
  const query = useGitDiffDetails(target.workspace, isOpen);
  const queryClient = useQueryClient();
  const { preferences } = useUiPreferences();
  const [disclosures, setDisclosures] = useState<Record<string, FileDisclosure>>({});

  const files = query.data ?? [];
  useEffect(() => {
    if (!target.selectedPath) return;
    const selectedPath = target.selectedPath;
    setDisclosures((current) => {
      const next = { ...current };
      for (const file of files) {
        const previous = current[file.path] ?? { collapsed: true, version: 0 };
        const collapsed = file.path !== selectedPath;
        if (previous.collapsed !== collapsed) {
          next[file.path] = { collapsed, version: previous.version + 1 };
        }
      }
      const selected = current[selectedPath] ?? { collapsed: true, version: 0 };
      if (!files.some((file) => file.path === selectedPath) && selected.collapsed) {
        next[selectedPath] = { collapsed: false, version: selected.version + 1 };
      }
      return next;
    });
  }, [files, target.selectedPath]);
  const expandedFiles = useMemo(
    () => files.filter((file) => !file.binary && !(disclosures[file.path]?.collapsed ?? true)),
    [disclosures, files],
  );
  const filePatchQueries = useQueries({
    queries: expandedFiles.map((file) => ({
      ...gitDiffFilePatchQueryOptions(target.workspace, file.path),
      select: parseFilePatch,
    })),
  });
  const filePatchQueryByPath = useMemo(() => {
    const result = new Map<string, (typeof filePatchQueries)[number]>();
    expandedFiles.forEach((file, index) => {
      result.set(file.path, filePatchQueries[index]);
    });
    return result;
  }, [expandedFiles, filePatchQueries]);
  const isRefreshing = query.isFetching || filePatchQueries.some((patchQuery) => patchQuery.isFetching);
  const themeType = useMemo(() => {
    const mode = getUiThemePresetMode(preferences.theme.preset ?? "system");
    if (mode !== "system") return mode;
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }, [preferences.theme.preset]);
  const diffOptions = useMemo(
    () => ({
      diffStyle: "unified" as const,
      theme: { light: "github-light", dark: "github-dark" },
      themeType,
    }),
    [themeType],
  );
  const items = useMemo<CodeViewItem<undefined>[]>(() => {
    const result: CodeViewItem<undefined>[] = [];
    for (const file of files) {
      const state = disclosures[file.path] ?? { collapsed: true, version: 0 };
      const patchQuery = filePatchQueryByPath.get(file.path);
      const fileDiff = patchQuery?.data;
      const version = state.version + (patchQuery?.dataUpdatedAt ?? 0);
      if (fileDiff) {
        result.push({
          id: file.path,
          type: "diff",
          fileDiff,
          collapsed: state.collapsed,
          version,
        });
      } else {
        result.push({
          id: file.path,
          type: "file",
          file: { name: file.path, contents: "" },
          collapsed: file.binary ? false : state.collapsed,
          version: file.binary ? 0 : version,
        });
      }
    }
    return result;
  }, [disclosures, filePatchQueryByPath, files]);

  async function refreshDiff() {
    await Promise.all([
      query.refetch(),
      queryClient.invalidateQueries({
        queryKey: gitDiffSummaryQueryKey(target.workspace),
      }),
      queryClient.invalidateQueries({
        queryKey: gitDiffFilePatchQueryKey(target.workspace),
      }),
    ]);
  }

  function toggleFile(path: string) {
    setDisclosures((current) => {
      const previous = current[path] ?? { collapsed: true, version: 0 };
      return {
        ...current,
        [path]: {
          collapsed: !previous.collapsed,
          version: previous.version + 1,
        },
      };
    });
  }

  return (
    <GitDiffReviewPaneView
      data={query.data}
      isLoading={query.isLoading}
      isError={query.isError}
      isOpen={isOpen}
      isRefreshing={isRefreshing}
      items={items}
      patchStatusByPath={filePatchQueryByPath}
      diffOptions={diffOptions}
      onRefresh={() => void refreshDiff()}
      onToggle={toggleFile}
    />
  );
}

function parseFilePatch(patch: string) {
  return parsePatchFiles(patch).flatMap((entry) => entry.files)[0] ?? null;
}
