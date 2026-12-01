import { beforeEach, describe, expect, it, vi } from "vitest";

const callOrder: string[] = [];
const ensureAppServer = vi.hoisted(() => vi.fn());
const prepareAppServer = vi.hoisted(() => vi.fn());
const configureAppServer = vi.hoisted(() => vi.fn());
const startAppServerEventStore = vi.hoisted(() => vi.fn());

vi.mock("./api", () => ({ ensureAppServer, prepareAppServer, configureAppServer }));
vi.mock("./event-store", () => ({ startAppServerEventStore }));
vi.mock("./runtime", () => ({ isMockAppServerRuntime: false }));

import { ensureAppServerRuntime } from "./app-server-runtime";

describe("ensureAppServerRuntime", () => {
  beforeEach(() => {
    callOrder.length = 0;
    startAppServerEventStore.mockImplementation(async () => {
      callOrder.push("events");
    });
    prepareAppServer.mockImplementation(async () => {
      callOrder.push("prepare");
    });
    ensureAppServer.mockImplementation(async () => {
      callOrder.push("ensure");
      return {
        socketPath: "/tmp/ruxex-test.sock",
        appServerVersion: "test-app-server",
      };
    });
    configureAppServer.mockImplementation(async () => {
      callOrder.push("configure");
    });
  });

  it("prepares the runtime before connecting and configures the connected AppServer", async () => {
    await expect(ensureAppServerRuntime()).resolves.toMatchObject({
      appServerVersion: "test-app-server",
    });

    expect(callOrder).toEqual(["events", "prepare", "ensure", "configure"]);
  });
});
