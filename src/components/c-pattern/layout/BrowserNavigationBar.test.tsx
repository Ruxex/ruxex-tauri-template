// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { i18n } from "@/app/i18n";

import { BrowserNavigationBar } from "./BrowserNavigationBar";

function LocationProbe() {
  const location = useLocation();

  return <output data-testid="location">{location.pathname}</output>;
}

describe("BrowserNavigationBar", () => {
  afterEach(cleanup);

  it("moves backward and forward through browser history", () => {
    render(
      <MemoryRouter initialEntries={["/home", "/settings"]} initialIndex={1}>
        <BrowserNavigationBar />
        <LocationProbe />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByTestId("location").textContent).toBe("/home");

    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect(screen.getByTestId("location").textContent).toBe("/settings");
  });

  it("uses a compact, subdued visual treatment", () => {
    render(
      <MemoryRouter>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );

    const navigation = screen.getByRole("navigation", {
      name: "Browser navigation",
    });
    expect(navigation.className).toContain("h-8");
    expect(navigation.className).toContain("bg-base-200/70");
    expect(navigation.className).toContain("text-base-content/60");
    expect(screen.getByRole("button", { name: "Back" }).className).toContain("btn-xs");
  });

  it("toggles the right pane from the global header", () => {
    const onToggleRightPane = vi.fn();
    render(
      <MemoryRouter>
        <BrowserNavigationBar onToggleRightPane={onToggleRightPane} rightPaneOpen={false} />
      </MemoryRouter>,
    );

    const button = screen.getByRole("button", { name: "Open right pane" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(onToggleRightPane).toHaveBeenCalledOnce();
  });

  it("toggles the left sidebar from the global header", () => {
    const onToggleSidebar = vi.fn();
    render(
      <MemoryRouter>
        <BrowserNavigationBar onToggleSidebar={onToggleSidebar} sidebarOpen={false} />
      </MemoryRouter>,
    );

    const button = screen.getByRole("button", { name: "Open sidebar" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(onToggleSidebar).toHaveBeenCalledOnce();
  });

  it("removes the sidebar-sized gap before breadcrumbs while collapsed", () => {
    render(
      <MemoryRouter>
        <BrowserNavigationBar onToggleSidebar={vi.fn()} sidebarOpen={false} />
      </MemoryRouter>,
    );

    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb.className).toContain("pl-2");
    expect(breadcrumb.previousElementSibling?.className).toContain("w-auto");
  });

  it("uses directional rectangle icons for pane toggles", () => {
    const { rerender } = render(
      <MemoryRouter>
        <BrowserNavigationBar
          onToggleRightPane={vi.fn()}
          onToggleSidebar={vi.fn()}
          rightPaneOpen={false}
          sidebarOpen={false}
        />
      </MemoryRouter>,
    );

    const openSidebarIcon = screen
      .getByRole("button", { name: "Open sidebar" })
      .querySelector("path")
      ?.getAttribute("d");
    const openRightPaneIcon = screen
      .getByRole("button", { name: "Open right pane" })
      .querySelector("path")
      ?.getAttribute("d");
    expect(openSidebarIcon).toBeTruthy();
    expect(openRightPaneIcon).toBeTruthy();
    expect(openSidebarIcon).not.toBe(openRightPaneIcon);

    rerender(
      <MemoryRouter>
        <BrowserNavigationBar onToggleRightPane={vi.fn()} onToggleSidebar={vi.fn()} rightPaneOpen sidebarOpen />
      </MemoryRouter>,
    );

    const closeSidebarIcon = screen
      .getByRole("button", { name: "Close sidebar" })
      .querySelector("path")
      ?.getAttribute("d");
    const closeRightPaneIcon = screen
      .getByRole("button", { name: "Close right pane" })
      .querySelector("path")
      ?.getAttribute("d");
    expect(closeSidebarIcon).toBe(openRightPaneIcon);
    expect(closeRightPaneIcon).toBe(openSidebarIcon);
  });

  it("renders breadcrumbs for the current route", () => {
    render(
      <MemoryRouter initialEntries={["/settings/appearance"]}>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );

    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    expect(screen.getByText("Appearance")).toBeTruthy();
  });

  it("renders the archived chats settings breadcrumb", () => {
    render(
      <MemoryRouter initialEntries={["/settings/archive"]}>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );

    expect(screen.getByText("Archived chats")).toBeTruthy();
  });

  it.each([
    ["/settings/app-server", "App Server"],
    ["/settings/hooks", "Hooks"],
    ["/settings/marketplaces", "Plugin marketplaces"],
    ["/settings/mcp-servers", "MCP servers"],
  ])("renders the %s settings breadcrumb", (pathname, label) => {
    render(
      <MemoryRouter initialEntries={[pathname]}>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );

    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
  });

  it("renders the chat title in the shared breadcrumb", () => {
    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <BrowserNavigationBar chatTitle="Command demo" />
      </MemoryRouter>,
    );

    expect(screen.getByText("Command demo")).toBeTruthy();
    expect(screen.queryByText("Conversation")).toBeNull();
  });

  it("renders the chats hierarchy for a chat without a project", () => {
    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <BrowserNavigationBar chatTitle="Command demo" />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "Chats" }).getAttribute("href")).toBe("/chats");
    expect(screen.getByText("Command demo")).toBeTruthy();
  });

  it("renders the project hierarchy for a project chat", () => {
    render(
      <MemoryRouter initialEntries={["/chat/thread-1"]}>
        <BrowserNavigationBar chatProjectId="project-1" chatTitle="Command demo" projectTitle="Ruxex" />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "Projects" }).getAttribute("href")).toBe("/projects");
    expect(screen.getByRole("link", { name: "Ruxex" }).getAttribute("href")).toBe("/projects/project-1");
    expect(screen.getByText("Command demo")).toBeTruthy();
  });

  it("renders the project list and project name in the project breadcrumb", () => {
    render(
      <MemoryRouter initialEntries={["/projects/project-1"]}>
        <BrowserNavigationBar projectTitle="Ruxex" />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "Projects" }).getAttribute("href")).toBe("/projects");
    expect(screen.getByText("Ruxex")).toBeTruthy();
  });

  it("renders plugin details beneath the Plugins breadcrumb", () => {
    render(
      <MemoryRouter initialEntries={["/capabilities/plugins/openai-curated/calendar"]}>
        <BrowserNavigationBar />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "Plugins" }).getAttribute("href")).toBe("/capabilities/plugins");
    expect(screen.getByText("calendar")).toBeTruthy();
  });
});

it("updates Japanese navigation and accessibility labels live while preserving user titles", async () => {
  render(
    <MemoryRouter initialEntries={["/chat/t-1"]}>
      <BrowserNavigationBar chatTitle="My conversation" onToggleSidebar={vi.fn()} />
    </MemoryRouter>,
  );
  await act(() => i18n.changeLanguage("ja"));
  expect(screen.getByRole("navigation", { name: "ブラウザーナビゲーション" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "戻る" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "サイドバーを閉じる" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "チャット" })).toBeTruthy();
  expect(screen.getByText("My conversation")).toBeTruthy();
});
