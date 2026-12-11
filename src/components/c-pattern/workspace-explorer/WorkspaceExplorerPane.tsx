import { ArrowPathIcon, ChevronRightIcon, FolderIcon, XMarkIcon } from "@heroicons/react/16/solid";
import { Icon } from "@iconify/react";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Tree, TreeItem, TreeItemContent } from "react-aria-components";
import { Collection } from "react-aria-components/Collection";
import { useTranslation } from "react-i18next";
import { requestAppServerMethod } from "@/app-server/api";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/a-element/layout/resizable";
import type { FsReadDirectoryEntry } from "@/protocol/generated/v2/FsReadDirectoryEntry";
import { FilePreviewCode } from "./FilePreviewCode";
import { fileIconForName } from "./fileIconForName";
import { bytesFromBase64, filePreviewKindForName, MAX_PREVIEW_BYTES } from "./filePreview";

type DirectoryState = {
  entries: FsReadDirectoryEntry[];
  status: "loading" | "loaded" | "error";
};

type WorkspaceExplorerPaneProps = {
  workspace: string;
  readDirectory?: (path: string) => Promise<FsReadDirectoryEntry[]>;
  readFile?: (path: string) => Promise<string>;
};

type ExplorerItem = FsReadDirectoryEntry & { path: string };

type FilePreviewState =
  | { path: string; status: "loading" | "error" | "too-large" | "unsupported" }
  | { path: string; status: "text"; contents: string }
  | { path: string; status: "image"; url: string };

function pathForChild(parent: string, child: string): string {
  const separator = parent.includes("\\") && !parent.includes("/") ? "\\" : "/";
  return `${parent}${parent.endsWith("/") || parent.endsWith("\\") ? "" : separator}${child}`;
}

function workspaceName(workspace: string): string {
  return workspace.split(/[\\/]/).filter(Boolean).at(-1) || workspace;
}

function sortEntries(entries: FsReadDirectoryEntry[]): FsReadDirectoryEntry[] {
  return [...entries].sort((left, right) => {
    if (left.isDirectory !== right.isDirectory) return left.isDirectory ? -1 : 1;
    return left.fileName.localeCompare(right.fileName, undefined, { numeric: true, sensitivity: "base" });
  });
}

function entriesForPath(entries: FsReadDirectoryEntry[], parentPath: string): ExplorerItem[] {
  return entries.map((entry) => ({ ...entry, path: pathForChild(parentPath, entry.fileName) }));
}

function statusItemId(path: string, status: string): string {
  return `workspace-explorer:${status}:${encodeURIComponent(path)}`;
}

export function WorkspaceExplorerPane({
  workspace,
  readDirectory = readWorkspaceDirectory,
  readFile = readWorkspaceFile,
}: WorkspaceExplorerPaneProps) {
  const { t } = useTranslation("navigation");
  const [directories, setDirectories] = useState<Record<string, DirectoryState>>({});
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());
  const [selectedFile, setSelectedFile] = useState<ExplorerItem | null>(null);
  const [preview, setPreview] = useState<FilePreviewState | null>(null);
  const directoriesRef = useRef(directories);
  const inFlightRef = useRef(new Set<string>());
  const generationRef = useRef(0);

  const updateDirectory = useCallback((path: string, state: DirectoryState) => {
    setDirectories((current) => {
      const next = { ...current, [path]: state };
      directoriesRef.current = next;
      return next;
    });
  }, []);

  const loadDirectory = useCallback(
    async (path: string, force = false) => {
      if (inFlightRef.current.has(path)) return;
      if (!force && directoriesRef.current[path]?.status === "loaded") return;

      inFlightRef.current.add(path);
      const generation = generationRef.current;
      updateDirectory(path, { entries: directoriesRef.current[path]?.entries ?? [], status: "loading" });
      try {
        const entries = await readDirectory(path);
        if (generation !== generationRef.current) return;
        updateDirectory(path, { entries: sortEntries(entries), status: "loaded" });
      } catch {
        if (generation !== generationRef.current) return;
        updateDirectory(path, { entries: [], status: "error" });
      } finally {
        if (generation === generationRef.current) inFlightRef.current.delete(path);
      }
    },
    [readDirectory, updateDirectory],
  );

  useEffect(() => {
    void loadDirectory(workspace);
  }, [loadDirectory, workspace]);

  const refresh = useCallback(() => {
    generationRef.current += 1;
    inFlightRef.current.clear();
    directoriesRef.current = {};
    setDirectories({});
    setExpandedPaths(new Set());
    setSelectedFile(null);
    void loadDirectory(workspace, true);
  }, [loadDirectory, workspace]);

  useEffect(() => {
    if (!selectedFile) {
      setPreview(null);
      return;
    }
    const previewPath = selectedFile.path;
    const previewFileName = selectedFile.fileName;
    const previewKind = filePreviewKindForName(previewFileName);
    if (!previewKind) {
      setPreview({ path: previewPath, status: "unsupported" });
      return;
    }

    let current = true;
    let imageUrl: string | null = null;
    setPreview({ path: previewPath, status: "loading" });

    void readFile(previewPath)
      .then((dataBase64) => {
        if (!current) return;
        if (dataBase64.length > Math.ceil(MAX_PREVIEW_BYTES / 3) * 4) {
          setPreview({ path: previewPath, status: "too-large" });
          return;
        }

        const bytes = bytesFromBase64(dataBase64);
        if (previewKind.kind === "image") {
          imageUrl = URL.createObjectURL(new Blob([bytes], { type: previewKind.mimeType }));
          setPreview({ path: previewPath, status: "image", url: imageUrl });
          return;
        }

        const contents = new TextDecoder("utf-8").decode(bytes);
        setPreview({ path: previewPath, status: "text", contents });
      })
      .catch(() => {
        if (current) setPreview({ path: previewPath, status: "error" });
      });

    return () => {
      current = false;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [readFile, selectedFile]);

  const retryPreview = useCallback(() => {
    setSelectedFile((current) => (current ? { ...current } : current));
  }, []);

  const onExpandedChange = useCallback(
    (keys: Set<string | number>) => {
      const next = new Set([...keys].filter((key): key is string => typeof key === "string"));
      setExpandedPaths(next);
      for (const path of next) {
        if (!expandedPaths.has(path)) void loadDirectory(path);
      }
    },
    [expandedPaths, loadDirectory],
  );

  const renderItem = (item: ExplorerItem) => {
    const directory = directories[item.path];
    const expanded = expandedPaths.has(item.path);
    const children = directory?.status === "loaded" ? entriesForPath(directory.entries, item.path) : [];
    const hasChildren = item.isDirectory && !(directory?.status === "loaded" && directory.entries.length === 0);

    return (
      <TreeItem
        className={() =>
          `group/tree flex min-h-7 min-w-0 items-center rounded text-left text-xs focus-visible:outline-2 focus-visible:outline-primary ${
            selectedFile?.path === item.path
              ? "bg-primary/10 text-base-content"
              : "text-base-content/80 hover:bg-base-200"
          }`
        }
        aria-current={selectedFile?.path === item.path ? "true" : undefined}
        hasChildItems={hasChildren}
        id={item.path}
        key={item.path}
        onAction={() => {
          if (item.isDirectory) {
            setExpandedPaths((current) => {
              const next = new Set(current);
              if (next.has(item.path)) {
                next.delete(item.path);
              } else {
                next.add(item.path);
                void loadDirectory(item.path);
              }
              return next;
            });
          } else {
            if (item.isFile) setSelectedFile(item);
          }
        }}
        style={({ level }) => ({ paddingInlineStart: `${level * 12 + 8}px` })}
        textValue={item.fileName}
      >
        <TreeItemContent>
          <div className="flex min-h-7 min-w-0 flex-1 items-center gap-1.5 rounded px-2" title={item.fileName}>
            {item.isDirectory ? (
              <>
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3 shrink-0 transition-transform group-data-[expanded]/tree:rotate-90"
                />
                <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-base-content/60" />
              </>
            ) : (
              <Icon aria-hidden="true" className="size-4 shrink-0" icon={fileIconForName(item.fileName)} />
            )}
            <span className="truncate">{item.fileName}</span>
          </div>
        </TreeItemContent>
        {item.isDirectory && expanded && (
          <>
            {directory?.status === "loaded" && (
              <Collection items={children}>{(child) => renderItem(child)}</Collection>
            )}
            {directory?.status === "loading" && (
              <TreeItem id={statusItemId(item.path, "loading")} isDisabled textValue={t("loadingDirectory")}>
                <TreeItemContent>
                  <span className="px-2 py-1 text-xs text-base-content/60">{t("loadingDirectory")}</span>
                </TreeItemContent>
              </TreeItem>
            )}
            {directory?.status === "error" && (
              <TreeItem id={statusItemId(item.path, "error")} textValue={t("failedToReadDirectory")}>
                <TreeItemContent>
                  <div className="flex items-center gap-2 px-2 py-1 text-xs">
                    <span className="min-w-0 text-error">{t("failedToReadDirectory")}</span>
                    <Button
                      className="btn btn-ghost btn-xs shrink-0"
                      onPress={() => void loadDirectory(item.path, true)}
                    >
                      {t("retryDirectoryRead")}
                    </Button>
                  </div>
                </TreeItemContent>
              </TreeItem>
            )}
            {directory?.status === "loaded" && directory.entries.length === 0 && (
              <TreeItem id={statusItemId(item.path, "empty")} isDisabled textValue={t("emptyDirectory")}>
                <TreeItemContent>
                  <span className="px-2 py-1 text-xs text-base-content/60">{t("emptyDirectory")}</span>
                </TreeItemContent>
              </TreeItem>
            )}
          </>
        )}
      </TreeItem>
    );
  };

  const root = directories[workspace];
  const rootItems = root?.status === "loaded" ? entriesForPath(root.entries, workspace) : [];
  const rootContent =
    !root || root.status === "loading" ? (
      <p className="px-2 py-1 text-xs text-base-content/60">{t("loadingDirectory")}</p>
    ) : root.status === "error" ? (
      <div className="grid justify-items-start gap-2 p-2 text-xs" role="alert">
        <p className="text-error">{t("failedToReadDirectory")}</p>
        <button className="btn btn-ghost btn-xs" onClick={refresh} type="button">
          {t("retryDirectoryRead")}
        </button>
      </div>
    ) : root.entries.length === 0 ? (
      <p className="px-2 py-1 text-xs text-base-content/60">{t("emptyDirectory")}</p>
    ) : (
      <Tree
        aria-label={t("workspaceExplorer")}
        className="h-full outline-none"
        expandedKeys={expandedPaths}
        onExpandedChange={onExpandedChange}
        selectionMode="none"
      >
        <Collection items={rootItems}>{(item) => renderItem(item)}</Collection>
      </Tree>
    );
  const treePane = (
    <div
      aria-busy={!root || root.status === "loading"}
      className="h-full min-h-0 w-full min-w-0 overflow-auto overscroll-contain p-2"
    >
      {rootContent}
    </div>
  );

  return (
    <section aria-label={t("workspaceExplorer")} className="flex h-full min-h-0 flex-col bg-base-100">
      <header className="flex min-h-11 items-center justify-between gap-2 border-b border-base-300 px-3">
        <h2 className="min-w-0 truncate text-sm font-medium" title={workspace}>
          {workspaceName(workspace)}
        </h2>
        <button
          aria-label={t("refreshExplorer")}
          className="btn btn-ghost btn-sm btn-square shrink-0"
          onClick={refresh}
          type="button"
        >
          <ArrowPathIcon aria-hidden="true" className="size-4" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        {selectedFile ? (
          <ResizablePanelGroup className="flex min-h-0 flex-1" orientation="horizontal">
            <ResizablePanel className="min-h-0 min-w-0" defaultSize="42" maxSize="75" minSize={96}>
              {treePane}
            </ResizablePanel>
            <ResizableHandle aria-label={t("resizeExplorerPanes")} withHandle />
            <ResizablePanel className="min-h-0 min-w-0" defaultSize="58" minSize={96}>
              <aside aria-label={t("filePreview")} className="flex h-full min-h-0 min-w-0 flex-col">
                <header className="flex min-h-10 items-center border-b border-base-300 px-3">
                  <h3 className="min-w-0 flex-1 truncate text-xs font-medium" title={selectedFile.fileName}>
                    {selectedFile.fileName}
                  </h3>
                  <button
                    aria-label={t("closeFilePreview")}
                    className="btn btn-ghost btn-sm btn-square shrink-0"
                    onClick={() => setSelectedFile(null)}
                    type="button"
                  >
                    <XMarkIcon aria-hidden="true" className="size-4" />
                  </button>
                </header>
                <div className="flex min-h-0 flex-1 overflow-auto p-3">
                  {preview?.path !== selectedFile.path || preview.status === "loading" ? (
                    <p aria-live="polite" className="m-auto text-xs text-base-content/60">
                      {t("loadingPreview")}
                    </p>
                  ) : preview.status === "text" ? (
                    <FilePreviewCode contents={preview.contents} fileName={selectedFile.fileName} />
                  ) : preview.status === "image" ? (
                    <div className="flex h-full min-h-0 w-full items-center justify-center">
                      <img
                        alt={selectedFile.fileName}
                        className="max-h-full max-w-full object-contain"
                        src={preview.url}
                        width={640}
                        height={360}
                      />
                    </div>
                  ) : preview.status === "too-large" ? (
                    <p className="m-auto text-xs text-base-content/60">{t("previewFileTooLarge")}</p>
                  ) : preview.status === "unsupported" ? (
                    <p className="m-auto text-xs text-base-content/60">{t("unsupportedPreview")}</p>
                  ) : (
                    <div className="m-auto grid justify-items-center gap-2 text-center text-xs">
                      <p className="text-error">{t("filePreviewFailed")}</p>
                      <Button className="btn btn-ghost btn-xs" onPress={retryPreview}>
                        {t("retryPreview")}
                      </Button>
                    </div>
                  )}
                </div>
              </aside>
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          treePane
        )}
      </div>
    </section>
  );
}

async function readWorkspaceDirectory(path: string): Promise<FsReadDirectoryEntry[]> {
  const result = await requestAppServerMethod("fs/readDirectory", { path });
  return result.response.entries;
}

async function readWorkspaceFile(path: string): Promise<string> {
  const result = await requestAppServerMethod("fs/readFile", { path });
  return result.response.dataBase64;
}
