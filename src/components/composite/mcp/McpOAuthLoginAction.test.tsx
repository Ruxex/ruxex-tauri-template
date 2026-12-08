// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mutateAsync = vi.hoisted(() => vi.fn());
const openBrowserWindow = vi.hoisted(() => vi.fn());
vi.mock("@/app-server/hooks", () => ({ useMcpOauthLogin: () => ({ mutateAsync, isPending: false }) }));
vi.mock("@/platform/native", () => ({ openBrowserWindow }));
import { McpOAuthLoginAction } from "./McpOAuthLoginAction";

describe("McpOAuthLoginAction", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    openBrowserWindow.mockResolvedValue(undefined);
  });

  it("hides authentication until it is available", () => {
    render(<McpOAuthLoginAction name="example" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens a valid authorization URL returned by the server", async () => {
    mutateAsync.mockResolvedValue({ authorizationUrl: "https://example.com/authorize" });
    render(<McpOAuthLoginAction name="example" available />);
    fireEvent.click(screen.getByRole("button", { name: "Authenticate example" }));
    await waitFor(() => expect(openBrowserWindow).toHaveBeenCalledWith("https://example.com/authorize"));
    expect(mutateAsync).toHaveBeenCalledWith({ name: "example" });
  });

  it("rejects non-HTTP authorization URLs", async () => {
    mutateAsync.mockResolvedValue({ authorizationUrl: "javascript:alert(1)" });
    render(<McpOAuthLoginAction name="example" available />);
    fireEvent.click(screen.getByRole("button", { name: "Authenticate example" }));
    expect((await screen.findByRole("alert")).textContent).toContain("authorization URL is invalid");
    expect(openBrowserWindow).not.toHaveBeenCalled();
  });

  it("shows the login failure without opening a browser", async () => {
    mutateAsync.mockRejectedValue(new Error("Server unavailable"));
    render(<McpOAuthLoginAction name="example" available />);
    fireEvent.click(screen.getByRole("button", { name: "Authenticate example" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Server unavailable");
    expect(openBrowserWindow).not.toHaveBeenCalled();
  });
});
