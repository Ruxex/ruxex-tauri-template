import { useAppServerDaemon, useAppServerEvents, useAppServerStatus } from "@/app-server/hooks";
import { AppServerCard } from "@/components/c-pattern/settings/SettingsCards";

export function AppServerPage() {
  const daemon = useAppServerDaemon();
  const status = useAppServerStatus();
  const events = useAppServerEvents();
  return (
    <div className="space-y-6">
      <h2 className="text-3xl font-semibold tracking-tight">App Server</h2>
      <AppServerCard
        appServerVersion={status.data?.appServerVersion}
        appServerError={daemon.appServerError}
        connected={status.isSuccess && status.data !== null && status.data !== undefined}
        connectionError={status.isError ? status.error : undefined}
        controlError={daemon.control.error}
        daemon={daemon.status.data}
        daemonError={daemon.status.error}
        isAvailable={daemon.isAvailable}
        isFetching={status.isFetching}
        isRefreshing={daemon.status.isFetching}
        isPending={daemon.control.isPending}
        isUpdatePending={daemon.update.isPending}
        eventsConnected={events.connected}
        onAction={(action) => daemon.control.mutate(action)}
        onReconnect={() => void status.refetch()}
        onRefresh={() => void daemon.status.refetch()}
        onUpdate={() => daemon.update.mutate()}
        resynchronizing={events.resynchronizing}
        updateError={daemon.update.error}
      />
    </div>
  );
}
