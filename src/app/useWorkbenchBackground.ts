import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isTauri } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import { readImageFile } from "@/platform/native";

export function useWorkbenchBackground(imagePath: string | null, onImagePathChange: (path: string | null) => void) {
  const { t } = useTranslation("settings");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSelect = isTauri();

  useEffect(() => {
    let active = true;
    setError(null);
    if (imagePath) {
      void readImageFile(imagePath).catch(() => {
        if (active) setError(t("settings:workbenchBackgroundUnavailable"));
      });
    }
    return () => {
      active = false;
    };
  }, [imagePath, t]);

  async function selectImage() {
    if (!canSelect) return;
    setBusy(true);
    setError(null);
    try {
      const selected = await openDialog({
        multiple: false,
        title: t("settings:selectBackgroundImage"),
        filters: [{ name: t("settings:imageFiles"), extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
      });
      if (typeof selected !== "string") return;
      await readImageFile(selected);
      onImagePathChange(selected);
    } catch {
      setError(t("settings:workbenchBackgroundSelectError"));
    } finally {
      setBusy(false);
    }
  }

  function removeImage() {
    setError(null);
    onImagePathChange(null);
  }

  return { busy, canSelect, error, selectImage, removeImage };
}
