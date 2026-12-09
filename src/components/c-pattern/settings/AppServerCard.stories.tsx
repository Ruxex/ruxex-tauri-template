import type { Story } from "@ruxex/component-catalog";
import { AppServerCard } from "./AppServerCard";

export default { title: "C Pattern / Settings / App Server Card" };

export const RunningDaemon: Story = () => (
  <div className="max-w-3xl p-4">
    <AppServerCard
      appServerVersion="1.0.0"
      connected
      daemon={{
        managedRuxexPath: "/workspace/.ruxex",
        socketPath: "/tmp/ruxex.sock",
        status: "running",
      }}
      isAvailable
      isFetching={false}
      isPending={false}
      isRefreshing={false}
      isUpdatePending={false}
      onAction={() => undefined}
      onReconnect={() => undefined}
      onRefresh={() => undefined}
      onUpdate={() => undefined}
      resynchronizing={false}
    />
  </div>
);
