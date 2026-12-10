// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppProviders } from "@/app/providers";
import { AccountPage } from "@/pages/AccountPage";
import { HomePage } from "@/pages/HomePage";
import { MockAppServer } from "@/test-support/mock-app-server";

const { invoke, isTauri } = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn(() => true) }));
const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@/app-server/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-server/hooks")>()),
  useAppServerConnected: () => true,
}));
vi.mock("@/components/b-control/conversation/ComposerMessageInput", () => ({
  ComposerMessageInput: ({
    disabled,
    onChange,
    onKeyDown,
    placeholder,
    value,
  }: {
    disabled: boolean;
    onChange: (value: string) => void;
    onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
    placeholder: string;
    value: string;
  }) => (
    <textarea
      aria-label="Message"
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      value={value}
    />
  ),
}));

describe("desktop app-server flow", () => {
  let server: MockAppServer;

  beforeEach(() => {
    server = new MockAppServer();
    invoke.mockReset();
    invoke.mockImplementation((command: string, args: unknown) => {
      if (command === "goblin_settings_read") return Promise.resolve({ enabled: false });
      if (command === "system_prompt_read") return Promise.resolve("");
      if (command === "system_prompt_update") return Promise.resolve(undefined);
      if (command === "create_chat_workspace") {
        return Promise.resolve("/home/test/.ruxex/workspaces/chat-1");
      }
      if (command === "prepare_app_server" || command === "configure_app_server") {
        return Promise.resolve(undefined);
      }
      if (command === "ensure_app_server") {
        return Promise.resolve({ socketPath: "/tmp/test.sock", appServerVersion: "test" });
      }
      return server.invoke(command, args as never);
    });
    listen.mockReset();
    listen.mockResolvedValue(() => undefined);
    server.respond("model/list", { data: [], nextCursor: null });
    server.respond("account/read", { account: null } as never);
    server.respond("account/login/start", { type: "apiKey" });
    server.respond("thread/start", {
      thread: { id: "thread-created" },
    } as never);
    server.respond("thread/resume", {
      thread: { id: "thread-created" },
    } as never);
    server.respond("turn/start", { turn: { id: "turn-created" } } as never);
  });

  afterEach(() => {
    cleanup();
  });

  it("creates a thread and sends its first message through the mock app server", async () => {
    const router = createMemoryRouter(
      [
        { path: "/", element: <HomePage /> },
        { path: "/chat/:threadId", element: <p>Thread created</p> },
      ],
      { initialEntries: ["/"] },
    );

    render(<AppProviders router={router} />);

    await screen.findByRole("heading", { name: "Let's get started" });
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Review this project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/chat/thread-created"));

    expect(server.requests.map((request) => request.method)).toEqual(["thread/start", "turn/start"]);
    expect(server.requests[0]).toMatchObject({
      method: "thread/start",
      params: {
        cwd: "/home/test/.ruxex/workspaces/chat-1",
        approvalPolicy: "on-request",
        sandbox: "workspace-write",
      },
    });
    expect(server.requests[1]).toMatchObject({
      method: "turn/start",
      params: {
        threadId: "thread-created",
        input: [{ type: "text", text: "Review this project", text_elements: [] }],
      },
    });
  });

  it("logs in with an API key and refreshes account data", async () => {
    const router = createMemoryRouter([{ path: "/settings/account", element: <AccountPage /> }], {
      initialEntries: ["/settings/account"],
    });

    render(<AppProviders router={router} />);

    fireEvent.change(await screen.findByLabelText("API key"), {
      target: { value: "test-api-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Log in" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/account"));

    expect(invoke).toHaveBeenCalledWith("ensure_app_server");
    expect(server.requests.map((request) => request.method)).toEqual(["account/login/start", "account/read"]);
    expect(server.requests[0]).toMatchObject({
      method: "account/login/start",
      params: { type: "apiKey", apiKey: "test-api-key" },
    });
  });
});
