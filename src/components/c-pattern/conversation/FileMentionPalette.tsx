import { type KeyboardEvent, forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { FuzzyFileSearchResult } from "@/protocol";

type FileMentionPaletteProps = {
  disabled: boolean;
  error?: Error | null;
  files: FuzzyFileSearchResult[];
  id?: string;
  isLoading?: boolean;
  mode?: "hint" | "unavailable" | "results";
  onActiveOptionChange?: (id: string | null) => void;
  onDismiss?: () => void;
  onSelect: (file: FuzzyFileSearchResult) => void;
  unavailableMessage?: string;
};

export type FileMentionPaletteHandle = {
  handleKeyDown: (event: Pick<KeyboardEvent<HTMLDivElement>, "key" | "preventDefault">) => void;
};

export const FileMentionPalette = forwardRef<FileMentionPaletteHandle, FileMentionPaletteProps>(
  function FileMentionPalette(
    {
      disabled,
      error = null,
      files,
      id = "file-mention-palette",
      isLoading = false,
      mode = "results",
      onActiveOptionChange,
      onDismiss,
      onSelect,
      unavailableMessage,
    },
    ref,
  ) {
    const { t } = useTranslation("conversation");
    const visibleFiles = mode === "results" && !isLoading && !error ? files.slice(0, 50) : [];
    const filesRef = useRef(visibleFiles);
    filesRef.current = visibleFiles;
    const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const [activeIndex, setActiveIndex] = useState(0);
    const hasVisibleOptions = mode === "results" && visibleFiles.length > 0;
    const highlightedIndex = hasVisibleOptions ? Math.min(activeIndex, visibleFiles.length - 1) : 0;
    const activeOptionId = hasVisibleOptions ? `file-mention-option-${highlightedIndex}` : null;
    const activeFile = visibleFiles[highlightedIndex];

    useEffect(() => {
      onActiveOptionChange?.(activeOptionId);
    }, [activeOptionId, onActiveOptionChange]);

    useEffect(() => {
      if (!activeFile) return;
      optionRefs.current[highlightedIndex]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }, [activeFile, highlightedIndex]);

    const selectFile = useCallback(
      (index: number) => {
        const file = filesRef.current[index];
        if (disabled || !file) return;
        onSelect(file);
      },
      [disabled, onSelect],
    );

    const handleKeyDown = useCallback(
      (event: Pick<KeyboardEvent<HTMLDivElement>, "key" | "preventDefault">) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDismiss?.();
          return;
        }
        const currentFiles = mode === "results" ? filesRef.current : [];
        if (!currentFiles.length || disabled) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const direction = event.key === "ArrowDown" ? 1 : -1;
          setActiveIndex((current) => (current + direction + currentFiles.length) % currentFiles.length);
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          selectFile(highlightedIndex);
        }
      },
      [disabled, highlightedIndex, mode, onDismiss, selectFile],
    );

    useImperativeHandle(ref, () => ({ handleKeyDown }), [handleKeyDown]);

    function optionProps(index: number) {
      const active = index === highlightedIndex;
      return {
        "aria-selected": active,
        className: active ? "active bg-primary/20 font-semibold text-base-content" : undefined,
        "data-active": active ? "true" : undefined,
        id: `file-mention-option-${index}`,
        onMouseEnter: () => setActiveIndex(index),
        ref: (element: HTMLButtonElement | null) => {
          optionRefs.current[index] = element;
        },
        tabIndex: -1,
      };
    }

    const panelClassName = "mb-2 max-h-72 overflow-y-auto rounded-box border border-base-300 bg-base-100 p-2";

    return (
      <div className="contents" data-file-mention-palette="true">
        {mode === "hint" && (
          <div className={panelClassName} id={id} role="status">
            <div className="px-2 py-2">
              <p className="text-sm font-semibold text-base-content">{t("fileSearchTitle")}</p>
              <p className="mt-1 text-xs text-base-content/60">{t("fileSearchPrompt")}</p>
            </div>
          </div>
        )}
        {mode === "unavailable" && (
          <div className={panelClassName} id={id} role="status">
            <p className="px-2 py-2 text-xs text-base-content/60">{unavailableMessage}</p>
          </div>
        )}
        {mode === "results" && (
          <div aria-label={t("fileMentions")} className={panelClassName} id={id} role="listbox">
            {isLoading && (
              <p className="px-2 py-2 text-xs text-base-content/60" role="status">
                {t("searchingFiles")}
              </p>
            )}
            {!isLoading && error && (
              <p className="px-2 py-2 text-xs text-error" role="alert">
                {t("fileSearchError")}
              </p>
            )}
            {!isLoading && !error && !visibleFiles.length && (
              <p className="px-2 py-2 text-xs text-base-content/60">{t("noMatchingFiles")}</p>
            )}
            {!isLoading && !error && Boolean(visibleFiles.length) && (
              <ul className="menu menu-vertical w-full gap-1 p-0" role="presentation">
                {visibleFiles.map((file, index) => (
                  <li key={`${file.root}:${file.path}`}>
                    <button
                      aria-label={file.path}
                      {...optionProps(index)}
                      disabled={disabled}
                      onClick={() => selectFile(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      role="option"
                      type="button"
                    >
                      <span className="min-w-0 truncate text-left">{file.path}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    );
  },
);
