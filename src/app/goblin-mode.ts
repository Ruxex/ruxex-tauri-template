import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { appServerQueryKeys } from "@/app-server/query-keys";
import {
  DEFAULT_GOBLIN_SETTINGS,
  readGoblinSettings,
  updateGoblinSettings,
  type GoblinSettings,
} from "@/platform/native";

export const GOBLIN_SETTINGS_QUERY_KEY = ["platform", "goblin-settings"] as const;
const GOBLIN_SETTINGS_EVENT = "ruxex:goblin-settings-updated";

export function publishGoblinSettings(settings: GoblinSettings) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(GOBLIN_SETTINGS_EVENT, { detail: settings }));
  }
}

export function subscribeGoblinSettings(listener: (settings: GoblinSettings) => void) {
  if (typeof window === "undefined") return () => undefined;
  const onSettingsUpdated = (event: Event) => {
    const settings = (event as CustomEvent<GoblinSettings>).detail;
    if (settings && typeof settings.enabled === "boolean") listener(settings);
  };
  window.addEventListener(GOBLIN_SETTINGS_EVENT, onSettingsUpdated);
  return () => window.removeEventListener(GOBLIN_SETTINGS_EVENT, onSettingsUpdated);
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
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: GOBLIN_SETTINGS_QUERY_KEY });
      const previous = queryClient.getQueryData<GoblinSettings>(GOBLIN_SETTINGS_QUERY_KEY) ?? DEFAULT_GOBLIN_SETTINGS;
      const next = { ...previous, ...patch };
      queryClient.setQueryData(GOBLIN_SETTINGS_QUERY_KEY, next);
      publishGoblinSettings(next);
      return { previous };
    },
    onError: (_error, _patch, context) => {
      if (!context) return;
      queryClient.setQueryData(GOBLIN_SETTINGS_QUERY_KEY, context.previous);
      publishGoblinSettings(context.previous);
    },
    onSuccess: (next) => {
      queryClient.setQueryData(GOBLIN_SETTINGS_QUERY_KEY, next);
      void queryClient.invalidateQueries({ queryKey: appServerQueryKeys.skills });
      publishGoblinSettings(next);
    },
  });

  useEffect(() => {
    return subscribeGoblinSettings((next) => {
      void queryClient.cancelQueries({ queryKey: GOBLIN_SETTINGS_QUERY_KEY }).then(() => {
        queryClient.setQueryData(GOBLIN_SETTINGS_QUERY_KEY, next);
        void queryClient.invalidateQueries({ queryKey: appServerQueryKeys.skills });
      });
    });
  }, [queryClient]);

  const value = settings.data ?? DEFAULT_GOBLIN_SETTINGS;

  return {
    ...value,
    isLoading: settings.isLoading,
    isUpdating: updateSettings.isPending,
    loadError: settings.error,
    saveError: updateSettings.error,
    error: settings.error ?? updateSettings.error,
    updateSettings: updateSettings.mutateAsync,
  };
}
