import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ensureAppServerRuntime } from "@/app-server/app-server-runtime";
import { controlAppServerDaemon, type AppServerDaemonAction } from "@/app-server/daemon-api";
import { appServerQueryKeys } from "@/app-server/query-keys";
import { isNativeDesktopRuntime } from "@/app-server/runtime";

export function useAppServerDaemon() {
  const queryClient = useQueryClient();
  const appServerStatus = useQuery({
    queryKey: appServerQueryKeys.status,
    queryFn: ensureAppServerRuntime,
    enabled: isNativeDesktopRuntime,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const status = useQuery({
    queryKey: appServerQueryKeys.daemonStatus,
    queryFn: () => controlAppServerDaemon("version"),
    enabled: isNativeDesktopRuntime && appServerStatus.isSuccess,
    retry: false,
    staleTime: 0,
  });

  const control = useMutation({
    mutationFn: (action: AppServerDaemonAction) => controlAppServerDaemon(action),
    onSuccess: async (output, action) => {
      queryClient.setQueryData(appServerQueryKeys.daemonStatus, output);
      if (action === "stop" || action === "forceStop") {
        queryClient.setQueryData(appServerQueryKeys.status, null);
        return;
      }
      if (action === "version" || !isNativeDesktopRuntime) {
        return;
      }

      const connectedStatus = await ensureAppServerRuntime();
      queryClient.setQueryData(appServerQueryKeys.status, connectedStatus);
    },
    onError: (_error, action) => {
      if (action !== "version") {
        queryClient.setQueryData(appServerQueryKeys.status, null);
      }
    },
  });

  const update = useMutation({
    mutationFn: async () => {
      const stopped = await controlAppServerDaemon("stop");
      queryClient.setQueryData(appServerQueryKeys.daemonStatus, stopped);
      queryClient.setQueryData(appServerQueryKeys.status, null);

      const started = await controlAppServerDaemon("start");
      queryClient.setQueryData(appServerQueryKeys.daemonStatus, started);
      const connectedStatus = await ensureAppServerRuntime();
      queryClient.setQueryData(appServerQueryKeys.status, connectedStatus);
      return started;
    },
    onError: () => {
      queryClient.setQueryData(appServerQueryKeys.status, null);
    },
  });

  return {
    status,
    control,
    isAvailable: isNativeDesktopRuntime,
    appServerError: appServerStatus.error,
    update,
  };
}
