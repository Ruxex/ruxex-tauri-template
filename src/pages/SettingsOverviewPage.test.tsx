// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readQuickPanelShortcut = vi.hoisted(() => vi.fn());
const updateQuickPanelShortcut = vi.hoisted(() => vi.fn());
const detectEditorCommand = vi.hoisted(() => vi.fn());
const readSystemPrompt = vi.hoisted(() => vi.fn());
const updateSystemPrompt = vi.hoisted(() => vi.fn());

vi.mock("@/platform/native", () => ({
  readQuickPanelShortcut,
  updateQuickPanelShortcut,
  detectEditorCommand,
  readSystemPrompt,
  updateSystemPrompt,
}));

import { DEFAULT_UI_PREFERENCES, UI_PREFERENCES_KEY, UiPreferencesProvider } from "@/app/ui-preferences";
import { SettingsOverviewPage } from "./SettingsOverviewPage";

function renderPage() {
  return render(
    <UiPreferencesProvider>
      <SettingsOverviewPage />
    </UiPreferencesProvider>,
  );
}

describe("SettingsOverviewPage", () => {
  afterEach(cleanup);

  beforeEach(() => {
    window.localStorage.clear();
    readQuickPanelShortcut.mockReset();
    updateQuickPanelShortcut.mockReset();
    detectEditorCommand.mockReset().mockResolvedValue(null);
    readSystemPrompt.mockReset().mockResolvedValue("");
    updateSystemPrompt.mockReset().mockResolvedValue(undefined);
    readQuickPanelShortcut.mockResolvedValue({
      shortcut: "CmdOrCtrl+Alt+R",
      defaultShortcut: "CmdOrCtrl+Shift+Space",
    });
    updateQuickPanelShortcut.mockImplementation(async (shortcut: string) => ({
      shortcut,
      defaultShortcut: "CmdOrCtrl+Shift+Space",
    }));
  });

  it("explains that global shortcuts are unavailable on Linux Wayland", async () => {
    window.localStorage.setItem(UI_PREFERENCES_KEY, JSON.stringify({ ...DEFAULT_UI_PREFERENCES, language: "en" }));
    renderPage();

    await screen.findByRole("textbox", {
      name: "Quick panel shortcut",
    });

    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    expect(screen.getByText("Linux / Wayland global shortcuts are currently unavailable.")).toBeTruthy();
  });

  it("translates the Wayland shortcut notice into Japanese", async () => {
    window.localStorage.setItem(UI_PREFERENCES_KEY, JSON.stringify({ ...DEFAULT_UI_PREFERENCES, language: "ja" }));
    renderPage();

    expect(await screen.findByText("Linux / Waylandではグローバルショートカットは現在利用できません。")).toBeTruthy();
  });

  it("loads the native shortcut and saves a new value", async () => {
    renderPage();

    const input = await screen.findByRole("textbox", {
      name: "Quick panel shortcut",
    });
    expect(input).toHaveProperty("value", "CmdOrCtrl+Alt+R");

    fireEvent.keyDown(input, {
      code: "KeyT",
      ctrlKey: true,
      key: "t",
      altKey: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(updateQuickPanelShortcut).toHaveBeenCalledWith("CmdOrCtrl+Alt+T"));
    expect(input).toHaveProperty("value", "CmdOrCtrl+Alt+T");
  });

  it("loads and saves the system prompt", async () => {
    readSystemPrompt.mockResolvedValue("Existing prompt");
    renderPage();

    const prompt = await screen.findByRole("textbox", { name: "System prompt" });
    expect(prompt).toHaveProperty("value", "Existing prompt");
    fireEvent.change(prompt, { target: { value: "Updated prompt" } });
    fireEvent.click(screen.getByRole("button", { name: "Save system prompt" }));

    await waitFor(() => expect(updateSystemPrompt).toHaveBeenCalledWith("Updated prompt"));
    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("records a shortcut from the keys the user presses", async () => {
    renderPage();
    const input = await screen.findByRole("textbox", {
      name: "Quick panel shortcut",
    });

    expect(input).toHaveProperty("readOnly", true);
    fireEvent.keyDown(input, {
      code: "KeyP",
      ctrlKey: true,
      key: "p",
      shiftKey: true,
    });

    expect(input).toHaveProperty("value", "CmdOrCtrl+Shift+P");
  });

  it("resets the shortcut to the native default", async () => {
    renderPage();
    const input = await screen.findByRole("textbox", {
      name: "Quick panel shortcut",
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(updateQuickPanelShortcut).toHaveBeenCalledWith("CmdOrCtrl+Shift+Space"));
    expect(input).toHaveProperty("value", "CmdOrCtrl+Shift+Space");
  });

  it("disables actions while saving and surfaces native errors", async () => {
    let resolveUpdate: (value: unknown) => void = () => undefined;
    updateQuickPanelShortcut.mockImplementationOnce(() => new Promise((resolve) => (resolveUpdate = resolve)));
    renderPage();
    const input = await screen.findByRole("textbox", {
      name: "Quick panel shortcut",
    });

    fireEvent.keyDown(input, {
      code: "KeyT",
      ctrlKey: true,
      key: "t",
      altKey: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
    resolveUpdate({
      shortcut: "CmdOrCtrl+Alt+T",
      defaultShortcut: "CmdOrCtrl+Shift+Space",
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false));

    updateQuickPanelShortcut.mockRejectedValueOnce(new Error("Shortcut is already in use."));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Shortcut is already in use.");
  });
  it("updates an existing fallback error without reloading the native shortcut", async () => {
    readQuickPanelShortcut.mockRejectedValueOnce("native failure");
    renderPage();
    expect((await screen.findByRole("alert")).textContent).toBe("Unable to load quick panel shortcut.");
    fireEvent.change(screen.getByRole("combobox", { name: "Language" }), {
      target: { value: "ja" },
    });
    expect(screen.getByRole("alert").textContent).toBe("クイックパネルのショートカットを読み込めませんでした。");
    expect(readQuickPanelShortcut).toHaveBeenCalledTimes(1);
  });
});

it("switches general settings and accessible names live using native language names", async () => {
  readQuickPanelShortcut.mockResolvedValue({
    shortcut: "CmdOrCtrl+Alt+R",
    defaultShortcut: "CmdOrCtrl+Shift+Space",
  });
  window.localStorage.clear();
  renderPage();
  const language = screen.getByRole("combobox", { name: "Language" });
  fireEvent.change(language, { target: { value: "ja" } });
  expect(screen.getByRole("heading", { name: "一般" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "言語" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "デスクトップ通知" })).toBeTruthy();
  expect(
    await screen.findByRole("textbox", {
      name: "クイックパネルのショートカット",
    }),
  ).toBeTruthy();
  expect(screen.getByRole("option", { name: "English" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "日本語" })).toBeTruthy();
  fireEvent.change(language, { target: { value: "en" } });
  expect(screen.getByRole("heading", { name: "General" })).toBeTruthy();
});
