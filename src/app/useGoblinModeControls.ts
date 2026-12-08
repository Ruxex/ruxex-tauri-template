import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { publishGoblinSettings, subscribeGoblinSettings } from "@/app/goblin-mode";
import { DEFAULT_GOBLIN_SETTINGS, readGoblinSettings, updateGoblinSettings } from "@/platform/native";

export function useGoblinModeControls() {
  const [goblinSettings, setGoblinSettings] = useState(DEFAULT_GOBLIN_SETTINGS);
  const goblinEnabled = goblinSettings.enabled;
  const [goblinIsLoading, setGoblinIsLoading] = useState(isTauri());
  const [goblinIsUpdating, setGoblinIsUpdating] = useState(false);
  const [isGoblinDialogOpen, setIsGoblinDialogOpen] = useState(false);
  const [goblinError, setGoblinError] = useState<"goblinModeLoadFailed" | "goblinModeSaveFailed" | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void readGoblinSettings()
      .then((settings) => {
        if (active) {
          setGoblinSettings(settings);
          setGoblinError(null);
        }
      })
      .catch(() => {
        if (active) setGoblinError("goblinModeLoadFailed");
      })
      .finally(() => {
        if (active) setGoblinIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => subscribeGoblinSettings(setGoblinSettings), []);
  useEffect(() => {
    document.documentElement.dataset.goblinMode = goblinEnabled ? "enabled" : "disabled";
  }, [goblinEnabled]);

  async function updateGoblinMode(enabled: boolean) {
    setGoblinIsUpdating(true);
    try {
      const next = await updateGoblinSettings({ enabled });
      setGoblinSettings(next);
      setGoblinError(null);
      publishGoblinSettings(next);
      setIsGoblinDialogOpen(false);
    } catch {
      // Keep the last persisted mode visible when saving fails.
      setGoblinError("goblinModeSaveFailed");
    } finally {
      setGoblinIsUpdating(false);
    }
  }

  return {
    isDesktop: isTauri(),
    goblinSettings,
    goblinEnabled,
    goblinIsLoading,
    goblinIsUpdating,
    isGoblinDialogOpen,
    setIsGoblinDialogOpen,
    goblinError,
    updateGoblinMode,
  };
}
