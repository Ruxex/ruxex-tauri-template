// @vitest-environment jsdom

import { BellIcon } from "@heroicons/react/24/outline";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/app/i18n";
import {
  AppServerCard,
  CapabilitiesCard,
  LanguageCard,
  NotificationsCard,
  RuntimeSummary,
  SettingsPanel,
  TypographyCard,
  UiPreferencesCard,
} from "./SettingsCards";

describe("settings cards", () => {
  afterEach(cleanup);

  it("shows the current app server state", () => {
    render(
      <AppServerCard
        connected
        daemon={{
          status: "running",
          pid: 123,
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending={false}
        isRefreshing={false}
        isUpdatePending={false}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
        onAction={vi.fn()}
      />,
    );

    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Synchronized")).toBeTruthy();
    expect(screen.getByText("Running")).toBeTruthy();
  });

  it("groups app server controls with distinct semantic variants", () => {
    const onAction = vi.fn();
    render(
      <AppServerCard
        connected
        daemon={{
          status: "running",
          pid: 123,
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending={false}
        isRefreshing={false}
        isUpdatePending={false}
        onAction={onAction}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
      />,
    );

    const reconnect = screen.getByRole("button", { name: "Reconnect" });
    const actionRow = reconnect.parentElement;

    expect(actionRow?.className).toContain("flex-wrap");
    expect(actionRow?.querySelectorAll("button")).toHaveLength(5);
    expect(reconnect.className).toContain("btn-outline");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.textContent).toBe("");
    expect(refresh.className).toContain("btn-square");
    expect(
      within(screen.getByRole("heading", { name: "App Server" }).parentElement as HTMLElement).getByRole("button", {
        name: "Refresh",
      }),
    ).toBe(refresh);
    expect(screen.getByRole("button", { name: "Restart" }).className).toContain("btn-outline");
    expect(screen.getByRole("button", { name: "Stop" }).className).toContain("btn-outline");
    expect(screen.queryByRole("button", { name: "Force stop" })).toBeNull();
    const stopOptions = screen.getByLabelText("Stop options");
    expect(stopOptions.className).toContain("btn-outline");
    fireEvent.click(stopOptions);
    const forceStopOption = screen.getByRole("menuitemradio", {
      name: "Force stop",
    });
    fireEvent.click(forceStopOption);
    expect(onAction).not.toHaveBeenCalled();
    const forceStopButton = screen.getByRole("button", { name: "Force stop" });
    fireEvent.click(forceStopButton);
    expect(onAction).not.toHaveBeenCalled();
    const confirmation = screen.getByRole("dialog", {
      name: "Force stop App Server?",
    });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Force stop" }));
    expect(onAction).toHaveBeenCalledWith("forceStop");
    expect(screen.getByText("Running")).toBeTruthy();
  });

  it("closes the App Server stop options when clicking outside", () => {
    render(
      <AppServerCard
        connected
        daemon={{
          status: "running",
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending={false}
        isRefreshing={false}
        isUpdatePending={false}
        onAction={vi.fn()}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
      />,
    );

    const stopOptions = screen.getByLabelText("Stop options");
    fireEvent.click(stopOptions);
    expect(stopOptions.closest("details")).toHaveProperty("open", true);
    expect(screen.getByRole("menuitemradio", { name: "Force stop" })).toBeTruthy();

    fireEvent.pointerDown(document.body);

    expect(stopOptions.closest("details")).toHaveProperty("open", false);
  });

  it("shows only Start when the daemon is not running", () => {
    render(
      <AppServerCard
        connected={false}
        daemon={{
          status: "notRunning",
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending={false}
        isRefreshing={false}
        isUpdatePending={false}
        onAction={vi.fn()}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
      />,
    );

    expect(screen.getByRole("button", { name: "Start" })).toBeTruthy();
    for (const name of ["Reconnect", "Restart", "Stop"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("shows progress and disables app server actions while one is running", () => {
    render(
      <AppServerCard
        connected
        daemon={{
          status: "running",
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending
        isRefreshing={false}
        isUpdatePending={false}
        onAction={vi.fn()}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
      />,
    );

    for (const name of ["Reconnect", "Refresh", "Restart", "Stop"]) {
      expect(screen.getByRole("button", { name })).toHaveProperty("disabled", true);
    }
    expect(screen.getByLabelText("Stop options").getAttribute("aria-disabled")).toBe("true");
  });

  it("groups runtime summaries into a single panel", () => {
    render(<RuntimeSummary modelCount={3} permissionCount={2} rateLimitName="Standard" />);

    expect(screen.getByRole("heading", { name: "Runtime summary" })).toBeTruthy();
  });

  it("expands the model summary to show model information", () => {
    render(
      <RuntimeSummary
        modelCount={1}
        models={[
          {
            id: "model-1",
            model: "catalog-model",
            displayName: "Catalog model",
            description: "A test model",
            inputModalities: ["text"],
            supportedReasoningEfforts: [],
          } as never,
        ]}
        permissionCount={0}
        rateLimitName="Standard"
      />,
    );

    const models = screen.getByText("1 available");
    const modelDetails = models.closest("details");
    expect(modelDetails?.open).toBe(false);
    fireEvent.click(models);
    expect(modelDetails?.open).toBe(true);
    expect(screen.getByText("Catalog model")).toBeTruthy();
    expect(screen.getByText("catalog-model")).toBeTruthy();
    expect(screen.getByText("A test model")).toBeTruthy();
  });

  it("shows capability states and typography preferences", () => {
    render(
      <>
        <CapabilitiesCard capabilities={{ browser: true, shell: false, native: "Unsupported" }} />
        <UiPreferencesCard onThemePresetChange={vi.fn()} preset="system" />
        <TypographyCard
          chatFontFamily="system-ui"
          onChatFontSizeChange={vi.fn()}
          onChatFontFamilyChange={vi.fn()}
          onReset={vi.fn()}
          onUiFontFamilyChange={vi.fn()}
          onUiFontSizeChange={vi.fn()}
          onUiZoomChange={vi.fn()}
          chatFontSize={16}
          uiFontFamily="system-ui"
          uiFontSize={16}
          uiZoom={100}
        />
      </>,
    );

    expect(screen.queryByText("Color mode")).toBeNull();
    expect(screen.getByRole("heading", { name: "Interface" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Typography" })).toBeTruthy();
    expect(screen.getByLabelText("Chat font size")).toBeTruthy();
    expect(screen.getByLabelText("UI font size")).toBeTruthy();
    expect(screen.getByRole("status", { name: "Enabled" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Disabled" })).toBeNull();
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getAllByRole("status", { name: "Unsupported" })).toHaveLength(2);
    expect(screen.queryByText("Show project sidebar")).toBeNull();
    expect(screen.queryByText("Show context drawer")).toBeNull();
  });

  it("humanizes provider capability keys", () => {
    render(<CapabilitiesCard capabilities={{ apiKeyModelDiscovery: true, namespaceTools: false }} />);

    expect(screen.getByText("API key model discovery")).toBeTruthy();
    expect(screen.getByText("Namespace tools")).toBeTruthy();
    expect(screen.queryByText("apiKeyModelDiscovery")).toBeNull();
  });

  it("offers built-in theme presets as realistic preview cards", () => {
    const onThemePresetChange = vi.fn();
    render(<UiPreferencesCard onThemePresetChange={onThemePresetChange} preset="system" />);

    const interfacePanel = screen.getByRole("heading", { name: "Interface" }).closest("section");
    expect(interfacePanel?.className).toContain("overflow-visible");
    const presetSelector = screen.getByTestId("theme-preset-selector") as HTMLDetailsElement;
    expect(presetSelector.className).toContain("relative");
    expect(presetSelector.className).toContain("z-50");
    expect(presetSelector.open).toBe(false);
    expect(presetSelector.querySelector("[data-theme-preview-panel]")).toBeTruthy();
    fireEvent.click(presetSelector.querySelector("summary") as HTMLElement);

    const presetGrid = within(presetSelector).getByRole("group", {
      name: "Theme preset options",
    });
    const presetPopover = presetGrid.parentElement;
    expect(presetPopover?.className).toContain("absolute");
    expect(presetPopover?.className).toContain("top-full");
    expect(presetPopover?.className).toContain("z-[60]");
    expect(
      [...presetGrid.querySelectorAll<HTMLElement>("[class]")].some((element) =>
        element.getAttribute("class")?.split(/\s+/).includes("sm:grid-cols-3"),
      ),
    ).toBe(true);
    expect(
      within(presetGrid).getByText(
        "Theme palettes are inspired by third-party projects. Ruxex is not affiliated with or endorsed by those projects.",
      ),
    ).toBeTruthy();
    expect(within(presetGrid).getAllByRole("button")).toHaveLength(15);
    expect(within(presetGrid).getByRole("button", { name: "GitHub Dark" }).getAttribute("aria-pressed")).toBe("false");
    expect(within(presetGrid).getByText("GitHub Dark")).toBeTruthy();
    expect(
      within(presetGrid).getByRole("button", { name: "System" }).querySelector("[data-theme-preview-panel]"),
    ).toBeTruthy();
    expect(
      within(presetGrid).getByRole("button", { name: "System" }).querySelector("[data-theme-selected]"),
    ).toBeTruthy();
    expect(within(presetGrid).queryByText("Follows OS")).toBeNull();
    expect(within(presetGrid).queryByText("LIGHT PALETTE")).toBeNull();
    expect(within(presetGrid).queryByText("DARK PALETTE")).toBeNull();
    expect(within(presetGrid).getByRole("button", { name: "System" }).className).toContain("min-h-32");
    fireEvent.click(within(presetGrid).getByRole("button", { name: "GitHub Dark" }));
    expect(onThemePresetChange).toHaveBeenCalledWith("github-dark");
    expect(presetSelector.open).toBe(false);
  });

  it("provides a font reset action", () => {
    const onReset = vi.fn();
    render(
      <TypographyCard
        chatFontFamily="system-ui"
        chatFontSize={18}
        onChatFontFamilyChange={vi.fn()}
        onChatFontSizeChange={vi.fn()}
        onReset={onReset}
        onUiFontFamilyChange={vi.fn()}
        onUiFontSizeChange={vi.fn()}
        onUiZoomChange={vi.fn()}
        uiFontFamily="system-ui"
        uiFontSize={16}
        uiZoom={100}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));

    expect(onReset).toHaveBeenCalledOnce();
  });

  it("renders language and notification settings in general panels", () => {
    render(
      <>
        <LanguageCard language="system" onLanguageChange={vi.fn()} />
        <NotificationsCard
          enabled
          sound="universfield-notification"
          onSoundChange={() => undefined}
          onEnabledChange={vi.fn()}
        />
      </>,
    );

    expect(screen.getByLabelText("Language")).toBeTruthy();
    expect(screen.getByLabelText("Desktop notifications")).toBeTruthy();
    expect(screen.getByRole("option", { name: "default1" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "default2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play preview" }).textContent).toBe("");
    expect(screen.getByRole("button", { name: "Play preview" })).toBeTruthy();
  });

  it("lets users select the bundled hand drum sound", () => {
    const onSoundChange = vi.fn();
    render(
      <NotificationsCard
        enabled
        sound="universfield-notification"
        onSoundChange={onSoundChange}
        onEnabledChange={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Notification sound"), { target: { value: "signature-hand-drum" } });
    expect(onSoundChange).toHaveBeenCalledWith("signature-hand-drum");
  });

  it("does not render redundant explanatory panel descriptions", () => {
    render(
      <>
        <NotificationsCard
          enabled
          sound="universfield-notification"
          onSoundChange={() => undefined}
          onEnabledChange={vi.fn()}
        />
        <UiPreferencesCard onThemePresetChange={vi.fn()} preset="system" />
        <TypographyCard
          chatFontFamily="system-ui"
          onChatFontSizeChange={vi.fn()}
          onChatFontFamilyChange={vi.fn()}
          onReset={vi.fn()}
          onUiFontFamilyChange={vi.fn()}
          onUiFontSizeChange={vi.fn()}
          onUiZoomChange={vi.fn()}
          chatFontSize={16}
          uiFontFamily="system-ui"
          uiFontSize={16}
          uiZoom={100}
        />
      </>,
    );

    expect(screen.queryByText("Control desktop notifications when the app is in the background.")).toBeNull();
    expect(screen.queryByText("These are local presentation preferences only.")).toBeNull();
    expect(screen.queryByText("Adjust chat content and interface text sizes.")).toBeNull();
  });

  it("keeps an explicitly supplied icon when the panel title changes", () => {
    render(
      <SettingsPanel icon={BellIcon} title="Renamed notification settings">
        <p>Content</p>
      </SettingsPanel>,
    );

    expect(screen.getByRole("heading", { name: "Renamed notification settings" }).querySelector("svg")).toBeTruthy();
  });

  it("translates daemon status and confirmation controls live in Japanese", async () => {
    const onAction = vi.fn();
    render(
      <AppServerCard
        connected
        daemon={{
          status: "running",
          pid: 123,
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending={false}
        isRefreshing={false}
        isUpdatePending={false}
        onAction={onAction}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
      />,
    );
    await act(() => i18n.changeLanguage("ja"));
    expect(screen.getByText("実行中")).toBeTruthy();
    expect(screen.getByText("接続済み")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "再起動" }));
    const dialog = screen.getByRole("dialog", {
      name: "App Serverを再起動しますか？",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "再起動" }));
    expect(onAction).toHaveBeenCalledWith("restart");
  });

  it.each([
    ["alreadyRunning", "Already Running", "実行済み"],
    ["started", "Started", "開始済み"],
    ["restarted", "Restarted", "再起動済み"],
    ["stopped", "Stopped", "停止済み"],
    ["notRunning", "Not Running", "未実行"],
    ["running", "Running", "実行中"],
  ] as const)("localizes the supported daemon status %s", async (status, english, japanese) => {
    render(
      <AppServerCard
        connected
        daemon={{
          status,
          managedRuxexPath: "/tmp/ruxex",
          socketPath: "/tmp/app.sock",
        }}
        isAvailable
        isFetching={false}
        isPending={false}
        isRefreshing={false}
        isUpdatePending={false}
        onAction={vi.fn()}
        onReconnect={vi.fn()}
        onRefresh={vi.fn()}
        onUpdate={vi.fn()}
        resynchronizing={false}
      />,
    );
    expect(screen.getByText(english)).toBeTruthy();
    await act(() => i18n.changeLanguage("ja"));
    expect(screen.getByText(japanese)).toBeTruthy();
    expect(screen.queryByText(english)).toBeNull();
  });
});
