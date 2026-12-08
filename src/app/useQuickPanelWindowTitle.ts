import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";
import { isNativeDesktopRuntime } from "@/app-server/runtime";

export function useQuickPanelWindowTitle(windowTitle: string) {
  useEffect(() => {
    if (!isNativeDesktopRuntime) return;
    void getCurrentWindow()
      .setTitle(windowTitle)
      .catch((error) => {
        console.error("Unable to set Quick Panel title.", error);
      });
  }, [windowTitle]);
}
