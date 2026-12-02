import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readGoblinSettings, updateGoblinSettings } from "@/platform/native";

export const GOBLIN_SETTINGS_QUERY_KEY = ["platform", "goblin-settings"] as const;
const GOBLIN_SETTINGS_EVENT = "ruxex:goblin-settings-updated";

export function publishGoblinSettings(settings: { enabled: boolean }) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(GOBLIN_SETTINGS_EVENT, { detail: settings }));
  }
}

export function useGoblinSettings() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: GOBLIN_SETTINGS_QUERY_KEY,
    queryFn: readGoblinSettings,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const updateSettings = useMutation({
    mutationFn: updateGoblinSettings,
    onSuccess: (next) => {
      queryClient.setQueryData(GOBLIN_SETTINGS_QUERY_KEY, next);
    },
  });

  useEffect(() => {
    const onSettingsUpdated = (event: Event) => {
      const settings = (event as CustomEvent<{ enabled: boolean }>).detail;
      if (!settings || typeof settings.enabled !== "boolean") return;
      void queryClient.cancelQueries({ queryKey: GOBLIN_SETTINGS_QUERY_KEY }).then(() => {
        queryClient.setQueryData(GOBLIN_SETTINGS_QUERY_KEY, settings);
      });
    };
    window.addEventListener(GOBLIN_SETTINGS_EVENT, onSettingsUpdated);
    return () => window.removeEventListener(GOBLIN_SETTINGS_EVENT, onSettingsUpdated);
  }, [queryClient]);

  return {
    enabled: settings.data?.enabled ?? false,
    isLoading: settings.isLoading,
    isUpdating: updateSettings.isPending,
    error: settings.error ?? updateSettings.error,
    setEnabled: updateSettings.mutateAsync,
  };
}
