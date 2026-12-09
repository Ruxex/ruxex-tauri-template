import { useEffect, useRef, useState, type RefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";

type FileDropPayload =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "leave" };

type FileDropEvent = { payload: FileDropPayload };

function isInsideComposer(element: HTMLElement | null, position: { x: number; y: number }): boolean {
  if (!element) return false;
  const bounds = element.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  const x = position.x / pixelRatio;
  const y = position.y / pixelRatio;
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
}

export function useComposerFileDrop(
  composerRef: RefObject<HTMLElement | null>,
  onFilesDropped: (paths: string[]) => void,
): boolean {
  const [isDragOver, setIsDragOver] = useState(false);
  const hasFileDrag = useRef(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const preventBrowserFileOpen = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", preventBrowserFileOpen, true);
    window.addEventListener("drop", preventBrowserFileOpen, true);

    const cleanup = () => {
      disposed = true;
      hasFileDrag.current = false;
      unlisten?.();
      window.removeEventListener("dragover", preventBrowserFileOpen, true);
      window.removeEventListener("drop", preventBrowserFileOpen, true);
      setIsDragOver(false);
    };

    if (!isTauri()) return cleanup;

    const handleDropEvent = (event: FileDropEvent) => {
      const { payload } = event;
      if (payload.type === "leave") {
        hasFileDrag.current = false;
        setIsDragOver(false);
        return;
      }
      const inside = isInsideComposer(composerRef.current, payload.position);
      if (payload.type === "drop") {
        hasFileDrag.current = false;
        setIsDragOver(false);
        if (inside && payload.paths.length > 0) onFilesDropped(payload.paths);
        return;
      }
      if (payload.type === "enter") {
        hasFileDrag.current = payload.paths.length > 0;
      }
      setIsDragOver(hasFileDrag.current && inside);
    };

    let listening: Promise<() => void>;
    try {
      listening = getCurrentWebview().onDragDropEvent(handleDropEvent);
    } catch {
      return cleanup;
    }
    void listening
      .then((stopListening) => {
        if (disposed) stopListening();
        else unlisten = stopListening;
      })
      .catch(() => {
        // The native file-drop API is unavailable outside the Tauri desktop runtime.
      });

    return cleanup;
  }, [composerRef, onFilesDropped]);

  return isDragOver;
}
