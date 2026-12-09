import { useCallback, useEffect, useState } from "react";

import type { PermissionMode } from "../../b-control/conversation/composer-model";
import { readGoblinThreadMarker } from "@/platform/native";

const COMPOSER_PERMISSION_KEY = "ruxex.chat-composer-permission.v1";

const PERMISSION_MODES = new Set<PermissionMode>(["ask", "read-only", "full-access"]);

function readStoredPermissionMode(): PermissionMode {
  if (typeof window === "undefined") {
    return "ask";
  }
  try {
    const value = window.localStorage.getItem(COMPOSER_PERMISSION_KEY);
    return value && PERMISSION_MODES.has(value as PermissionMode) ? (value as PermissionMode) : "ask";
  } catch {
    return "ask";
  }
}

export function useComposerPermission(threadId?: string) {
  const [storedPermissionMode, setPermissionModeState] = useState(readStoredPermissionMode);
  const [markedThreadId, setMarkedThreadId] = useState<string | null>(null);
  const [checkedThreadId, setCheckedThreadId] = useState<string | null>(null);

  useEffect(() => {
    if (!threadId) return;
    let active = true;
    setCheckedThreadId(null);
    void readGoblinThreadMarker(threadId)
      .then((marked) => {
        if (!active) return;
        setMarkedThreadId(marked ? threadId : null);
        setCheckedThreadId(threadId);
      })
      .catch(() => {
        // Keep the selector unavailable until the Goblin marker can be read.
      });
    return () => {
      active = false;
    };
  }, [threadId]);

  const isGoblinThread = Boolean(threadId && markedThreadId === threadId);
  const isGoblinMarkerLoading = Boolean(threadId && checkedThreadId !== threadId);
  const permissionMode = isGoblinThread ? "full-access" : storedPermissionMode;

  const setPermissionMode = useCallback(
    (mode: PermissionMode) => {
      if (isGoblinThread) return;
      setPermissionModeState(mode);
      try {
        window.localStorage.setItem(COMPOSER_PERMISSION_KEY, mode);
      } catch {
        // Keep the current session usable when browser storage is unavailable.
      }
    },
    [isGoblinThread],
  );

  return { permissionMode, setPermissionMode, isGoblinThread, isGoblinMarkerLoading };
}
