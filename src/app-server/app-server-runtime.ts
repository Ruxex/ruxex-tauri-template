import { configureAppServer, ensureAppServer, prepareAppServer, type AppServerStatus } from "./api";
import { startAppServerEventStore } from "./event-store";
import { isMockAppServerRuntime } from "./runtime";

export async function ensureAppServerRuntime(): Promise<AppServerStatus> {
  if (!isMockAppServerRuntime) {
    await startAppServerEventStore();
    await prepareAppServer();
  }
  const status = await ensureAppServer();
  if (!isMockAppServerRuntime) {
    await configureAppServer();
  }
  return status;
}
