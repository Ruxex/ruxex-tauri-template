import { useCallback, useState } from "react";

import type { PermissionMode } from "./composer-model";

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

export function useComposerPermission() {
  const [permissionMode, setPermissionModeState] = useState(readStoredPermissionMode);

  const setPermissionMode = useCallback((mode: PermissionMode) => {
    setPermissionModeState(mode);
    try {
      window.localStorage.setItem(COMPOSER_PERMISSION_KEY, mode);
    } catch {
      // Keep the current session usable when browser storage is unavailable.
    }
  }, []);

  return { permissionMode, setPermissionMode };
}
