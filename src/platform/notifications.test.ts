import { beforeEach, describe, expect, it, vi } from "vitest";

const isPermissionGranted = vi.hoisted(() => vi.fn());
const requestPermission = vi.hoisted(() => vi.fn());
const sendNotification = vi.hoisted(() => vi.fn());
const resolveResource = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted,
  requestPermission,
  sendNotification,
}));
vi.mock("@tauri-apps/api/path", () => ({ resolveResource }));

import type { AppServerEvent } from "@/app-server/events";
import { classifyAppServerEvent, createNotificationDispatcher, sendDesktopNotification } from "./notifications";

const completed = (turnId = "turn-1"): AppServerEvent => ({
  type: "serverNotification",
  data: {
    method: "turn/completed",
    params: {
      threadId: "thread-1",
      turn: { id: turnId, status: "completed", items: [] },
    },
  } as never,
});

describe("notification adapter", () => {
  beforeEach(() => {
    isPermissionGranted.mockReset();
    requestPermission.mockReset();
    sendNotification.mockReset();
    resolveResource.mockReset().mockResolvedValue("/resources/notification.wav");
  });

  it("classifies only actionable background events", () => {
    expect(classifyAppServerEvent(completed())).toMatchObject({
      id: "turn-completed:thread-1:turn-1",
      title: "Chat completed",
      body: "The chat response is complete.",
    });
    expect(
      classifyAppServerEvent({
        type: "serverRequest",
        data: {
          method: "item/commandExecution/requestApproval",
          id: 7,
          params: { threadId: "thread-1" },
        } as never,
      }),
    ).toMatchObject({ id: "server-request:7", title: "Action required" });
    expect(
      classifyAppServerEvent({
        type: "serverNotification",
        data: { method: "thread/status/changed", params: {} },
      } as never),
    ).toBeNull();
  });

  it("suppresses focused-window notifications and duplicate background events", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    let focused = true;
    const dispatcher = createNotificationDispatcher({
      isFocused: () => focused,
      send,
    });

    await expect(dispatcher.dispatch(completed())).resolves.toBe(false);
    focused = false;
    await expect(dispatcher.dispatch(completed())).resolves.toBe(true);
    await expect(dispatcher.dispatch(completed())).resolves.toBe(false);

    expect(send).toHaveBeenCalledOnce();
  });

  it("suppresses notifications when the preference is disabled", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const dispatcher = createNotificationDispatcher({
      enabled: () => false,
      isFocused: () => false,
      send,
    });

    await expect(dispatcher.dispatch(completed())).resolves.toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("suppresses a duplicate while the first notification is still sending", async () => {
    let resolveSend: (() => void) | undefined;
    const send = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSend = resolve;
        }),
    );
    const dispatcher = createNotificationDispatcher({
      isFocused: () => false,
      send,
    });

    const first = dispatcher.dispatch(completed());
    await Promise.resolve();
    await expect(dispatcher.dispatch(completed())).resolves.toBe(false);
    resolveSend?.();

    await expect(first).resolves.toBe(true);
    expect(send).toHaveBeenCalledOnce();
  });

  it("requests permission before sending a native notification", async () => {
    isPermissionGranted.mockResolvedValueOnce(false);
    requestPermission.mockResolvedValueOnce("granted");

    await sendDesktopNotification({
      id: "turn-1",
      title: "Turn completed",
      body: "done",
    });

    expect(requestPermission).toHaveBeenCalledOnce();
    expect(sendNotification).toHaveBeenCalledWith({
      id: expect.any(Number),
      title: "Turn completed",
      body: "done",
      sound: "/resources/notification.wav",
    });
  });

  it("resolves the selected hand drum sound for desktop notifications", async () => {
    isPermissionGranted.mockResolvedValueOnce(true);
    await sendDesktopNotification({ id: "turn-1", title: "Done", body: "done" }, "signature-hand-drum");
    expect(resolveResource).toHaveBeenCalledWith("resources/notification-hand-drum.wav");
  });

  it("passes the bundled notification sound to the notification plugin", async () => {
    isPermissionGranted.mockResolvedValueOnce(true);

    await sendDesktopNotification({
      id: "turn-1",
      title: "Turn completed",
      body: "done",
    });

    expect(sendNotification).toHaveBeenCalledWith({
      id: expect.any(Number),
      title: "Turn completed",
      body: "done",
      sound: "/resources/notification.wav",
    });
  });
});

describe("Japanese notification framing", () => {
  it("localizes titles and templates while retaining protocol status and server text", () => {
    expect(classifyAppServerEvent(completed(), "ja")).toMatchObject({
      title: "チャットが完了しました",
      body: "チャットの返信が完了しました。",
    });
    expect(
      classifyAppServerEvent(
        {
          type: "disconnected",
          data: { message: "provider/socket closed" },
        } as AppServerEvent,
        "ja",
      ),
    ).toMatchObject({
      title: "App Server の接続が切れました",
      body: "provider/socket closed",
    });
    expect(classifyAppServerEvent({ type: "serverRequest", data: { id: 7 } } as AppServerEvent, "ja")).toMatchObject({
      title: "操作が必要です",
      body: "App Server が承認または入力を待っています。",
    });
  });
});

it("reads the current notification language for each dispatch", async () => {
  const send = vi.fn().mockResolvedValue(undefined);
  let language: "en" | "ja" = "en";
  const dispatcher = createNotificationDispatcher({
    language: () => language,
    isFocused: () => false,
    send,
  });
  await dispatcher.dispatch(completed("english"));
  language = "ja";
  await dispatcher.dispatch(completed("japanese"));
  expect(send.mock.calls[0][0]).toMatchObject({ title: "Chat completed" });
  expect(send.mock.calls[1][0]).toMatchObject({
    title: "チャットが完了しました",
    body: "チャットの返信が完了しました。",
  });
});
