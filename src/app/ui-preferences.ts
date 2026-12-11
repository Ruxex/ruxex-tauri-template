import { isTauri } from "@tauri-apps/api/core";
import { createContext, createElement, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { detectEditorCommand, readImageFile } from "@/platform/native";
import { i18n, resolveUiLanguage, UI_LOCALES, type UiLocale, uiDirection } from "./i18n";

import {
  applyUiTheme,
  getSelectedUiCustomTheme,
  getUiThemePresetMode,
  UI_ACCENT_COLORS,
  UI_THEME_COLOR_KEYS,
  UI_THEME_PRESET_IDS,
  type UiCustomTheme,
  type UiTheme,
  type UiThemeColors,
  type UiThemePresetId,
} from "./ui-themes";

export * from "./ui-themes";

export const UI_PREFERENCES_KEY = "ruxex.ui-preferences";
const UI_PREFERENCES_VERSION = 17;

export type UiLanguage = "system" | UiLocale;
export const UI_LANGUAGE_OPTIONS: readonly UiLanguage[] = ["system", ...UI_LOCALES];
export const UI_FONT_SIZE_MIN = 10;
export const UI_FONT_SIZE_MAX = 32;
export const DEFAULT_CHAT_FONT_SIZE = 14;
export const DEFAULT_UI_FONT_SIZE = 14;
export const DEFAULT_EXPLORER_FONT_SIZE = DEFAULT_UI_FONT_SIZE;
export const DEFAULT_FONT_FAMILY = "system-ui";
export const UI_ZOOM_MIN = 75;
export const UI_ZOOM_MAX = 125;
export const DEFAULT_UI_ZOOM = 100;
export const SYSTEM_FONT_FALLBACKS = [
  "system-ui",
  "Inter",
  "Segoe UI",
  "San Francisco",
  "Roboto",
  "Noto Sans",
  "Arial",
  "sans-serif",
] as const;
export type UiFontFamily = string;
export type UiFontSize = number;

export function clampUiFontSize(value: number): UiFontSize {
  if (!Number.isFinite(value)) return DEFAULT_UI_FONT_SIZE;
  return Math.min(UI_FONT_SIZE_MAX, Math.max(UI_FONT_SIZE_MIN, Math.round(value)));
}

export function clampUiZoom(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_UI_ZOOM;
  return Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, Math.round(value / 5) * 5));
}
export const UI_NOTIFICATION_SOUND_OPTIONS = [
  { value: "universfield-notification", label: "default1" },
  { value: "signature-hand-drum", label: "default2" },
] as const;
export type UiNotificationSound = (typeof UI_NOTIFICATION_SOUND_OPTIONS)[number]["value"];
export const DEFAULT_UI_NOTIFICATION_SOUND: UiNotificationSound = "universfield-notification";
export const UI_NOTIFICATION_VOLUME_MIN = 0;
export const UI_NOTIFICATION_VOLUME_MAX = 100;
export const DEFAULT_UI_NOTIFICATION_VOLUME = 100;
export const UI_NOTIFICATION_SOUNDS: readonly UiNotificationSound[] = UI_NOTIFICATION_SOUND_OPTIONS.map(
  (option) => option.value,
);
type UiNotifications = {
  desktop: boolean;
  sound: UiNotificationSound;
  volume: number;
};
export type UiPreferences = {
  version: typeof UI_PREFERENCES_VERSION;
  sidebarCollapsed: boolean;
  editorCommand: string;
  language: UiLanguage;
  notifications: UiNotifications;
  theme: UiTheme;
  chatFontSize: UiFontSize;
  uiFontSize: UiFontSize;
  explorerFontSize: UiFontSize;
  chatFontFamily: UiFontFamily;
  uiFontFamily: UiFontFamily;
  uiZoom: number;
  goblinEffects: boolean;
  workbenchBackgroundImagePath: string | null;
};

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  version: UI_PREFERENCES_VERSION,
  sidebarCollapsed: false,
  editorCommand: "",
  language: "system",
  notifications: {
    desktop: true,
    sound: DEFAULT_UI_NOTIFICATION_SOUND,
    volume: DEFAULT_UI_NOTIFICATION_VOLUME,
  },
  theme: { accentColor: "blue", preset: "system" },
  chatFontSize: DEFAULT_CHAT_FONT_SIZE,
  uiFontSize: DEFAULT_UI_FONT_SIZE,
  explorerFontSize: DEFAULT_EXPLORER_FONT_SIZE,
  chatFontFamily: DEFAULT_FONT_FAMILY,
  uiFontFamily: DEFAULT_FONT_FAMILY,
  uiZoom: DEFAULT_UI_ZOOM,
  goblinEffects: true,
  workbenchBackgroundImagePath: null,
};

export type UiPreferencePatch = Partial<Omit<UiPreferences, "version">>;

type UiPreferencesContextValue = {
  preferences: UiPreferences;
  update: (patch: UiPreferencePatch) => void;
};

const UiPreferencesContext = createContext<UiPreferencesContextValue | null>(null);

export function updateUiPreferences(preferences: UiPreferences, patch: UiPreferencePatch): UiPreferences {
  return {
    ...preferences,
    ...patch,
    version: UI_PREFERENCES_VERSION,
  };
}

export function parseUiPreferences(raw: string | null): UiPreferences {
  if (!raw) {
    return DEFAULT_UI_PREFERENCES;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      (parsed.version !== 1 &&
        parsed.version !== 2 &&
        parsed.version !== 3 &&
        parsed.version !== 4 &&
        parsed.version !== 5 &&
        parsed.version !== 6 &&
        parsed.version !== 7 &&
        parsed.version !== 8 &&
        parsed.version !== 9 &&
        parsed.version !== 10 &&
        parsed.version !== 11 &&
        parsed.version !== 12 &&
        parsed.version !== 13 &&
        parsed.version !== 14 &&
        parsed.version !== 15 &&
        parsed.version !== 16 &&
        parsed.version !== UI_PREFERENCES_VERSION)
    ) {
      return DEFAULT_UI_PREFERENCES;
    }

    const legacyColorScheme =
      typeof parsed.colorScheme === "string"
        ? parsed.colorScheme
        : parsed.version === 1 && typeof parsed.theme === "string"
          ? parsed.theme
          : undefined;
    const storedTheme = isRecord(parsed.theme) ? parsed.theme : undefined;
    const legacyCustomTheme = readStoredCustomTheme(storedTheme?.custom);
    const customThemes = readStoredCustomThemes(storedTheme?.customThemes);
    if (legacyCustomTheme && !customThemes[legacyCustomTheme.name]) {
      customThemes[legacyCustomTheme.name] = legacyCustomTheme;
    }
    const storedCustomThemeName =
      typeof storedTheme?.customThemeName === "string" ? storedTheme.customThemeName.trim().slice(0, 60) : undefined;
    const customThemeName =
      storedTheme?.preset === "custom"
        ? storedCustomThemeName && customThemes[storedCustomThemeName]
          ? storedCustomThemeName
          : legacyCustomTheme?.name
        : undefined;
    const storedPreset =
      storedTheme?.preset === "custom" && customThemeName && customThemes[customThemeName]
        ? "custom"
        : readOptionalEnum(storedTheme?.preset, UI_THEME_PRESET_IDS);
    const legacyPreset =
      legacyColorScheme === "dark"
        ? "ruxex-dark"
        : legacyColorScheme === "light"
          ? "ruxex-light"
          : legacyColorScheme === "system"
            ? "system"
            : storedTheme?.preset === "daisyui"
              ? "system"
              : undefined;

    const storedNotifications = isRecord(parsed.notifications) ? parsed.notifications : undefined;
    const storedNotificationSound = readEnum(
      storedNotifications?.sound,
      UI_NOTIFICATION_SOUNDS,
      DEFAULT_UI_PREFERENCES.notifications.sound,
    );

    return {
      version: UI_PREFERENCES_VERSION,
      sidebarCollapsed: readBoolean(parsed.sidebarCollapsed, DEFAULT_UI_PREFERENCES.sidebarCollapsed),
      editorCommand: readEditorCommand(parsed.editorCommand),
      language: readEnum(parsed.language, UI_LANGUAGE_OPTIONS, DEFAULT_UI_PREFERENCES.language),
      notifications: {
        desktop: readBoolean(storedNotifications?.desktop, DEFAULT_UI_PREFERENCES.notifications.desktop),
        sound: storedNotificationSound,
        volume: clampNotificationVolume(storedNotifications?.volume),
      },
      theme: {
        accentColor: readEnum(storedTheme?.accentColor, UI_ACCENT_COLORS, DEFAULT_UI_PREFERENCES.theme.accentColor),
        preset: storedPreset ?? legacyPreset ?? DEFAULT_UI_PREFERENCES.theme.preset,
        colors: readThemeColors(storedTheme?.colors),
        ...(Object.keys(customThemes).length > 0 ? { customThemes } : {}),
        ...(storedPreset === "custom" && customThemeName ? { customThemeName } : {}),
      },
      chatFontSize: readFontSize(parsed.chatFontSize, DEFAULT_UI_PREFERENCES.chatFontSize),
      uiFontSize: readFontSize(parsed.uiFontSize, DEFAULT_UI_PREFERENCES.uiFontSize),
      explorerFontSize: readFontSize(parsed.explorerFontSize, DEFAULT_UI_PREFERENCES.explorerFontSize),
      chatFontFamily: readFontFamily(parsed.chatFontFamily, DEFAULT_UI_PREFERENCES.chatFontFamily),
      uiFontFamily: readFontFamily(parsed.uiFontFamily, DEFAULT_UI_PREFERENCES.uiFontFamily),
      uiZoom: clampUiZoom(typeof parsed.uiZoom === "number" ? parsed.uiZoom : DEFAULT_UI_PREFERENCES.uiZoom),
      goblinEffects: readBoolean(parsed.goblinEffects, DEFAULT_UI_PREFERENCES.goblinEffects),
      workbenchBackgroundImagePath: readImagePath(parsed.workbenchBackgroundImagePath),
    };
  } catch {
    return DEFAULT_UI_PREFERENCES;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function clampNotificationVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_UI_NOTIFICATION_VOLUME;
  }
  return Math.min(UI_NOTIFICATION_VOLUME_MAX, Math.max(UI_NOTIFICATION_VOLUME_MIN, Math.round(value)));
}

function readEnum<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return typeof value === "string" && values.includes(value as T) ? (value as T) : fallback;
}

function readOptionalEnum<T extends string>(value: unknown, values: readonly T[]): T | undefined {
  return typeof value === "string" && values.includes(value as T) ? (value as T) : undefined;
}

function readFontSize(value: unknown, fallback: UiFontSize): UiFontSize {
  return typeof value === "number" && Number.isInteger(value) && value >= UI_FONT_SIZE_MIN && value <= UI_FONT_SIZE_MAX
    ? value
    : fallback;
}

function readFontFamily(value: unknown, fallback: UiFontFamily): UiFontFamily {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function readEditorCommand(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 1024) : "";
}

function readImagePath(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 4096) : null;
}

function readThemeColors(value: unknown): UiThemeColors {
  if (!isRecord(value)) {
    return {};
  }

  const colors: UiThemeColors = {};
  for (const key of UI_THEME_COLOR_KEYS) {
    const color = value[key];
    if (typeof color === "string" && color.trim()) {
      colors[key] = color;
    }
  }
  return colors;
}

function readStoredCustomTheme(value: unknown): UiCustomTheme | undefined {
  if (!isRecord(value) || typeof value.name !== "string" || !value.name.trim()) return undefined;
  if (value.mode !== "light" && value.mode !== "dark") return undefined;
  const colors = readThemeColors(value.colors);
  if (UI_THEME_COLOR_KEYS.some((key) => !colors[key])) return undefined;
  return {
    name: value.name.trim().slice(0, 60),
    mode: value.mode,
    colors: colors as Record<(typeof UI_THEME_COLOR_KEYS)[number], string>,
  };
}

function readStoredCustomThemes(value: unknown): Record<string, UiCustomTheme> {
  const themes = Object.create(null) as Record<string, UiCustomTheme>;
  if (!isRecord(value)) return themes;

  for (const storedTheme of Object.values(value)) {
    const theme = readStoredCustomTheme(storedTheme);
    if (theme) themes[theme.name] = theme;
  }
  return themes;
}

function readStoredPreferences(): UiPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_UI_PREFERENCES;
  }
  return parseUiPreferences(window.localStorage.getItem(UI_PREFERENCES_KEY));
}

export function getEditorCommandPreference(): string {
  return readStoredPreferences().editorCommand;
}

function resolvedThemeMode(preset: UiThemePresetId): "light" | "dark" {
  const mode = getUiThemePresetMode(preset);
  if (mode !== "system") {
    return mode;
  }

  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function getUiThemeMode(theme: UiTheme): "light" | "dark" {
  if (theme.preset === "custom") return getSelectedUiCustomTheme(theme)?.mode ?? "light";
  return resolvedThemeMode(theme.preset ?? "system");
}

function useStoredUiPreferences(): UiPreferencesContextValue {
  const [preferences, setPreferences] = useState(readStoredPreferences);

  const update = useCallback((patch: UiPreferencePatch) => {
    // Storage is shared across windows; merge against it even before a queued
    // storage event arrives. Persist only local edits to avoid echoing events.
    const next = updateUiPreferences(readStoredPreferences(), patch);
    window.localStorage.setItem(UI_PREFERENCES_KEY, JSON.stringify(next));
    setPreferences(next);
  }, []);

  useEffect(() => {
    if (preferences.editorCommand) return;
    let active = true;
    void detectEditorCommand()
      .then((command) => {
        if (active && command && !readStoredPreferences().editorCommand) {
          update({ editorCommand: command });
        }
      })
      .catch(() => {
        // The editor default is optional when no desktop command is available.
      });
    return () => {
      active = false;
    };
  }, [preferences.editorCommand, update]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage || (event.key !== UI_PREFERENCES_KEY && event.key !== null))
        return;
      // Read the latest value: a queued event may describe an older write.
      setPreferences(readStoredPreferences());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.uiFontSize = String(preferences.uiFontSize);
    document.documentElement.dataset.goblinEffects = preferences.goblinEffects ? "enabled" : "disabled";
    document.documentElement.style.setProperty("--ruxex-ui-font-size", `${preferences.uiFontSize}px`);
    document.documentElement.style.setProperty("--ruxex-chat-font-size", `${preferences.chatFontSize}px`);
    document.documentElement.style.setProperty("--ruxex-explorer-font-size", `${preferences.explorerFontSize}px`);
    document.documentElement.style.setProperty("--ruxex-ui-font-family", preferences.uiFontFamily);
    document.documentElement.style.setProperty("--ruxex-chat-font-family", preferences.chatFontFamily);
    document.documentElement.style.zoom = `${preferences.uiZoom}%`;
  }, [preferences]);

  useEffect(() => {
    const root = document.documentElement;
    let active = true;
    root.dataset.workbenchBackground = "disabled";
    root.style.removeProperty("--ruxex-workbench-background-image");

    if (!preferences.workbenchBackgroundImagePath || !isTauri()) {
      return () => {
        active = false;
      };
    }

    void readImageFile(preferences.workbenchBackgroundImagePath)
      .then((dataUrl) => {
        if (active) {
          root.style.setProperty("--ruxex-workbench-background-image", `url("${dataUrl}")`);
          root.dataset.workbenchBackground = "enabled";
        }
      })
      .catch(() => {
        // Keep the saved path so the user can remove or replace an unavailable file.
      });

    return () => {
      active = false;
    };
  }, [preferences.workbenchBackgroundImagePath]);

  useEffect(() => {
    const applyLanguage = () => {
      const language = resolveUiLanguage(preferences.language);
      void i18n.changeLanguage(language);
      document.documentElement.lang = language;
      document.documentElement.dir = uiDirection(preferences.language);
    };
    applyLanguage();
    if (preferences.language !== "system") return;
    window.addEventListener("languagechange", applyLanguage);
    return () => window.removeEventListener("languagechange", applyLanguage);
  }, [preferences.language]);

  useEffect(() => {
    const preset = preferences.theme.preset ?? "system";
    const applyTheme = () => {
      const mode = getUiThemeMode(preferences.theme);
      document.documentElement.dataset.theme = mode;
      document.documentElement.removeAttribute("data-accent");
      applyUiTheme(preferences.theme, mode);
    };

    applyTheme();
    if (preset === "custom" || getUiThemePresetMode(preset) !== "system" || typeof window.matchMedia !== "function") {
      return;
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme();
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, [preferences.theme]);

  return { preferences, update };
}

export function UiPreferencesProvider({ children }: { children: ReactNode }) {
  const value = useStoredUiPreferences();
  return createElement(UiPreferencesContext.Provider, { value }, children);
}

export function useUiPreferences(): UiPreferencesContextValue {
  const value = useContext(UiPreferencesContext);
  if (!value) {
    throw new Error("useUiPreferences must be used within UiPreferencesProvider");
  }
  return value;
}
