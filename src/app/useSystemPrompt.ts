import { useEffect, useState } from "react";
import { readSystemPrompt, updateSystemPrompt } from "@/platform/native";
import { DEFAULT_SYSTEM_PROMPT } from "@/components/c-pattern/settings/system-prompt-default";

export function useSystemPrompt() {
  const [prompt, setPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [savedPrompt, setSavedPrompt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState<"saved" | "loadError" | "saveError" | null>(null);

  useEffect(() => {
    let active = true;
    const loadPrompt = typeof readSystemPrompt === "function" ? readSystemPrompt() : Promise.resolve("");
    void loadPrompt
      .then((value) => {
        if (!active) return;
        setPrompt(value.trim() ? value : DEFAULT_SYSTEM_PROMPT);
        setSavedPrompt(value);
      })
      .catch(() => {
        if (active) setStatus("loadError");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function save() {
    setIsSaving(true);
    setStatus(null);
    try {
      if (typeof updateSystemPrompt !== "function") {
        throw new Error("System prompt settings are unavailable.");
      }
      await updateSystemPrompt(prompt);
      setSavedPrompt(prompt);
      setStatus("saved");
    } catch {
      setStatus("saveError");
    } finally {
      setIsSaving(false);
    }
  }

  function resetToDefault() {
    setPrompt(DEFAULT_SYSTEM_PROMPT);
    setStatus(null);
  }

  function changePrompt(value: string) {
    setPrompt(value);
    setStatus(null);
  }
  return { prompt, savedPrompt, isLoading, isSaving, status, save, resetToDefault, changePrompt };
}
