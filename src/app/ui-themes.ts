export const UI_ACCENT_COLORS = ["blue", "violet", "emerald", "amber", "rose"] as const;
type UiAccentColor = (typeof UI_ACCENT_COLORS)[number];
export const UI_THEME_COLOR_KEYS = [
  "base-100",
  "base-200",
  "base-300",
  "base-content",
  "primary",
  "primary-content",
  "secondary",
  "secondary-content",
  "accent",
  "accent-content",
  "neutral",
  "neutral-content",
  "info",
  "info-content",
  "success",
  "success-content",
  "warning",
  "warning-content",
  "error",
  "error-content",
] as const;
export type UiThemeColorKey = (typeof UI_THEME_COLOR_KEYS)[number];
export type UiThemeColors = Partial<Record<UiThemeColorKey, string>>;
export type UiThemePresetMode = "system" | "light" | "dark";
export type UiThemePresetPreview = {
  background: string;
  surface: string;
  card: string;
  text: string;
  muted: string;
  primary: string;
  primaryContent: string;
  secondary: string;
  accent: string;
  accentContent: string;
};
export const UI_THEME_PRESET_IDS = [
  "system",
  "ruxex-light",
  "ruxex-dark",
  "ruxex-ink-mint",
  "vscode-dark",
  "github-light",
  "github-dark",
  "dracula",
  "nord",
  "solarized-light",
  "monokai",
  "tokyo-night",
  "catppuccin-mocha",
  "gruvbox-dark",
  "one-dark",
] as const;
export type UiThemePresetId = (typeof UI_THEME_PRESET_IDS)[number];
export type UiThemeSelectionId = UiThemePresetId | "custom";
export type UiThemePreset = {
  id: UiThemePresetId;
  label: string;
  colors: UiThemeColors;
};

const CONTENT_COLOR_PAIRS = [
  ["primary", "primary-content"],
  ["secondary", "secondary-content"],
  ["accent", "accent-content"],
  ["neutral", "neutral-content"],
  ["info", "info-content"],
  ["success", "success-content"],
  ["warning", "warning-content"],
  ["error", "error-content"],
] as const;

function parseRgbColor(value: string): [number, number, number] | null {
  const hex = value.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1];
  if (hex) {
    const fullHex = hex.length === 3 ? [...hex].map((digit) => `${digit}${digit}`).join("") : hex;
    return [0, 2, 4].map((index) => Number.parseInt(fullHex.slice(index, index + 2), 16)) as [number, number, number];
  }

  const rgb = value.trim().match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb && (rgb[4] === undefined || Number(rgb[4]) === 1)) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return null;
}

function getRgbColor(value: string): [number, number, number] | null {
  const parsed = parseRgbColor(value);
  if (parsed) return parsed;
  if (typeof document === "undefined" || !document.body) return null;

  const probe = document.createElement("span");
  probe.style.color = value;
  if (!probe.style.color) return null;
  probe.style.display = "none";
  document.body.append(probe);
  const computed = window.getComputedStyle(probe).color;
  probe.remove();
  return parseRgbColor(computed);
}

function getAccessibleContentColor(background: string): string | null {
  const rgb = getRgbColor(background);
  if (!rgb) return null;
  const luminance = rgb
    .map((channel) => {
      const normalized = channel / 255;
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    })
    .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const blackContrast = (luminance + 0.05) / 0.05;
  const whiteContrast = 1.05 / (luminance + 0.05);
  return blackContrast >= whiteContrast ? "#000000" : "#ffffff";
}

function createThemeColors({
  base100,
  base200,
  base300,
  baseContent,
  primary,
  primaryContent,
  secondary,
  accent,
  neutral,
  info,
  success,
  warning,
  error,
}: {
  base100: string;
  base200: string;
  base300: string;
  baseContent: string;
  primary: string;
  primaryContent?: string;
  secondary: string;
  accent: string;
  neutral: string;
  info: string;
  success: string;
  warning: string;
  error: string;
}): UiThemeColors {
  const contentColor = (color: string) => getAccessibleContentColor(color) ?? "#ffffff";
  return {
    "base-100": base100,
    "base-200": base200,
    "base-300": base300,
    "base-content": baseContent,
    primary,
    "primary-content": primaryContent ?? contentColor(primary),
    secondary,
    "secondary-content": contentColor(secondary),
    accent,
    "accent-content": contentColor(accent),
    neutral,
    "neutral-content": contentColor(neutral),
    info,
    "info-content": contentColor(info),
    success,
    "success-content": contentColor(success),
    warning,
    "warning-content": contentColor(warning),
    error,
    "error-content": contentColor(error),
  };
}

const RUXEX_LIGHT_COLORS = createThemeColors({
  base100: "#fefefe",
  base200: "#f6f8fc",
  base300: "#dbe4f0",
  baseContent: "#172033",
  primary: "#2563eb",
  primaryContent: "#ffffff",
  secondary: "#8b5cf6",
  accent: "#14b8a6",
  neutral: "#334155",
  info: "#0ea5e9",
  success: "#22c55e",
  warning: "#f59e0b",
  error: "#ef4444",
});

const RUXEX_DARK_COLORS = createThemeColors({
  base100: "#1c2a40",
  base200: "#0b1220",
  base300: "#34445d",
  baseContent: "#e2e8f0",
  primary: "#60a5fa",
  secondary: "#c084fc",
  accent: "#5eead4",
  neutral: "#64748b",
  info: "#38bdf8",
  success: "#4ade80",
  warning: "#fbbf24",
  error: "#fb7185",
});

const RUXEX_INK_MINT_COLORS = createThemeColors({
  base100: "#121a18",
  base200: "#0d1412",
  base300: "#22312c",
  baseContent: "#e6efe9",
  primary: "#4fd1c5",
  secondary: "#f6ad55",
  accent: "#fb7185",
  neutral: "#718096",
  info: "#63b3ed",
  success: "#68d391",
  warning: "#f6e05e",
  error: "#fc8181",
});

export const UI_THEME_PRESETS: readonly UiThemePreset[] = [
  { id: "system", label: "System", colors: {} },
  { id: "ruxex-light", label: "Ruxex Light", colors: RUXEX_LIGHT_COLORS },
  { id: "ruxex-dark", label: "Ruxex Dark", colors: RUXEX_DARK_COLORS },
  {
    id: "ruxex-ink-mint",
    label: "Ruxex Ink & Mint",
    colors: RUXEX_INK_MINT_COLORS,
  },
  {
    id: "vscode-dark",
    label: "VS Code Dark+",
    colors: createThemeColors({
      base100: "#1e1e1e",
      base200: "#252526",
      base300: "#333333",
      baseContent: "#d4d4d4",
      primary: "#006cbd",
      primaryContent: "#ffffff",
      secondary: "#569cd6",
      accent: "#c586c0",
      neutral: "#808080",
      info: "#4fc1ff",
      success: "#6a9955",
      warning: "#dcdcaa",
      error: "#f44747",
    }),
  },
  {
    id: "github-light",
    label: "GitHub Light",
    colors: createThemeColors({
      base100: "#ffffff",
      base200: "#f6f8fa",
      base300: "#d0d7de",
      baseContent: "#1f2328",
      primary: "#0969da",
      secondary: "#8250df",
      accent: "#1a7f37",
      neutral: "#6e7781",
      info: "#0969da",
      success: "#1a7f37",
      warning: "#9a6700",
      error: "#cf222e",
    }),
  },
  {
    id: "github-dark",
    label: "GitHub Dark",
    colors: createThemeColors({
      base100: "#0d1117",
      base200: "#161b22",
      base300: "#30363d",
      baseContent: "#e6edf3",
      primary: "#1a5fc7",
      primaryContent: "#ffffff",
      secondary: "#a371f7",
      accent: "#3fb950",
      neutral: "#8b949e",
      info: "#58a6ff",
      success: "#3fb950",
      warning: "#d29922",
      error: "#f85149",
    }),
  },
  {
    id: "dracula",
    label: "Dracula",
    colors: createThemeColors({
      base100: "#282a36",
      base200: "#44475a",
      base300: "#6272a4",
      baseContent: "#f8f8f2",
      primary: "#bd93f9",
      secondary: "#ff79c6",
      accent: "#50fa7b",
      neutral: "#6272a4",
      info: "#8be9fd",
      success: "#50fa7b",
      warning: "#ffb86c",
      error: "#ff5555",
    }),
  },
  {
    id: "nord",
    label: "Nord",
    colors: createThemeColors({
      base100: "#2e3440",
      base200: "#3b4252",
      base300: "#434c5e",
      baseContent: "#eceff4",
      primary: "#4a6d91",
      primaryContent: "#ffffff",
      secondary: "#b48ead",
      accent: "#88c0d0",
      neutral: "#4c566a",
      info: "#81a1c1",
      success: "#a3be8c",
      warning: "#ebcb8b",
      error: "#bf616a",
    }),
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    colors: createThemeColors({
      base100: "#fdf6e3",
      base200: "#eee8d5",
      base300: "#93a1a1",
      baseContent: "#586e75",
      primary: "#1d6fa5",
      primaryContent: "#ffffff",
      secondary: "#6c71c4",
      accent: "#2aa198",
      neutral: "#657b83",
      info: "#2aa198",
      success: "#859900",
      warning: "#b58900",
      error: "#dc322f",
    }),
  },
  {
    id: "monokai",
    label: "Monokai",
    colors: createThemeColors({
      base100: "#272822",
      base200: "#3e3d32",
      base300: "#75715e",
      baseContent: "#f8f8f2",
      primary: "#66d9ef",
      secondary: "#ae81ff",
      accent: "#a6e22e",
      neutral: "#75715e",
      info: "#66d9ef",
      success: "#a6e22e",
      warning: "#e6db74",
      error: "#f92672",
    }),
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    colors: createThemeColors({
      base100: "#1a1b26",
      base200: "#16161e",
      base300: "#292e42",
      baseContent: "#a9b1d6",
      primary: "#7aa2f7",
      secondary: "#bb9af7",
      accent: "#7dcfff",
      neutral: "#565f89",
      info: "#2ac3de",
      success: "#9ece6a",
      warning: "#e0af68",
      error: "#f7768e",
    }),
  },
  {
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    colors: createThemeColors({
      base100: "#1e1e2e",
      base200: "#181825",
      base300: "#313244",
      baseContent: "#cdd6f4",
      primary: "#cba6f7",
      secondary: "#f5c2e7",
      accent: "#94e2d5",
      neutral: "#6c7086",
      info: "#89dceb",
      success: "#a6e3a1",
      warning: "#f9e2af",
      error: "#f38ba8",
    }),
  },
  {
    id: "gruvbox-dark",
    label: "Gruvbox Dark",
    colors: createThemeColors({
      base100: "#282828",
      base200: "#3c3836",
      base300: "#504945",
      baseContent: "#ebdbb2",
      primary: "#83a598",
      secondary: "#d3869b",
      accent: "#b8bb26",
      neutral: "#928374",
      info: "#8ec07c",
      success: "#b8bb26",
      warning: "#fabd2f",
      error: "#fb4934",
    }),
  },
  {
    id: "one-dark",
    label: "One Dark",
    colors: createThemeColors({
      base100: "#282c34",
      base200: "#31353f",
      base300: "#393f4a",
      baseContent: "#abb2bf",
      primary: "#61afef",
      secondary: "#c678dd",
      accent: "#56b6c2",
      neutral: "#5c6370",
      info: "#61afef",
      success: "#98c379",
      warning: "#e5c07b",
      error: "#e86671",
    }),
  },
];

const DARK_THEME_PRESET_IDS = new Set<UiThemePresetId>([
  "ruxex-dark",
  "ruxex-ink-mint",
  "vscode-dark",
  "github-dark",
  "dracula",
  "nord",
  "monokai",
  "tokyo-night",
  "catppuccin-mocha",
  "gruvbox-dark",
  "one-dark",
]);

export function getUiThemePresetMode(preset: UiThemePresetId): UiThemePresetMode {
  if (preset === "system") return "system";
  return DARK_THEME_PRESET_IDS.has(preset) ? "dark" : "light";
}

function getUiThemePresetColors(preset: UiThemePreset, mode: "light" | "dark"): UiThemeColors {
  if (preset.id === "system") {
    return mode === "dark" ? RUXEX_DARK_COLORS : RUXEX_LIGHT_COLORS;
  }
  return preset.colors;
}

export function getUiThemePresetPreview(
  preset: UiThemePreset,
  mode: "light" | "dark" = "light",
): UiThemePresetPreview {
  return getUiThemePresetPreviewFromColors(getUiThemePresetColors(preset, mode));
}

export function getUiThemePresetPreviewFromColors(colors: UiThemeColors): UiThemePresetPreview {
  return {
    background: colors["base-200"] ?? "#f4f4f5",
    surface: colors["base-100"] ?? "#ffffff",
    card: colors["base-300"] ?? colors["base-200"] ?? "#e4e4e7",
    text: colors["base-content"] ?? "#27272a",
    muted: colors["base-content"] ?? colors.neutral ?? "#71717a",
    primary: colors.primary ?? "#4f46e5",
    primaryContent: colors["primary-content"] ?? "#ffffff",
    secondary: colors.secondary ?? "#c026d3",
    accent: colors.accent ?? "#14b8a6",
    accentContent: colors["accent-content"] ?? "#ffffff",
  };
}

export type UiTheme = {
  accentColor: UiAccentColor;
  preset?: UiThemeSelectionId;
  colors?: UiThemeColors;
  customThemes?: Record<string, UiCustomTheme>;
  customThemeName?: string;
};

export type UiCustomTheme = {
  name: string;
  mode: "light" | "dark";
  colors: Record<UiThemeColorKey, string>;
};

export type UiThemeFile = {
  version: 1;
  name: string;
  mode: "light" | "dark";
  colors: Record<UiThemeColorKey, string>;
};

export function getSelectedUiCustomTheme(theme: UiTheme): UiCustomTheme | undefined {
  const name = theme.customThemeName;
  const customThemes = theme.customThemes;
  return theme.preset === "custom" && name && customThemes && Object.hasOwn(customThemes, name)
    ? customThemes[name]
    : undefined;
}

function getAccessibleThemeColors(colors: UiThemeColors): UiThemeColors {
  const resolved = { ...colors };
  for (const [backgroundKey, contentKey] of CONTENT_COLOR_PAIRS) {
    if (!resolved[contentKey]?.trim() && resolved[backgroundKey]?.trim()) {
      const contentColor = getAccessibleContentColor(resolved[backgroundKey] ?? "");
      if (contentColor) resolved[contentKey] = contentColor;
    }
  }
  return resolved;
}

export function getUiThemeColors(
  presetId: UiThemePresetId,
  mode: "light" | "dark",
  overrides: UiThemeColors = {},
): UiThemeColors {
  const preset = UI_THEME_PRESETS.find((option) => option.id === presetId) ?? UI_THEME_PRESETS[0];
  return getAccessibleThemeColors({ ...getUiThemePresetColors(preset, mode), ...overrides });
}

export function getUiThemeColorsForTheme(theme: UiTheme, mode: "light" | "dark"): UiThemeColors {
  const customTheme = getSelectedUiCustomTheme(theme);
  if (customTheme) return customTheme.colors;
  const preset = theme.preset === "custom" ? "system" : (theme.preset ?? "system");
  return getUiThemeColors(preset, mode, theme.colors);
}

export function createUiThemeFile(theme: UiTheme, mode: "light" | "dark"): UiThemeFile {
  const customTheme = getSelectedUiCustomTheme(theme);
  const preset = UI_THEME_PRESETS.find((option) => option.id === theme.preset);
  const colors = getUiThemeColorsForTheme(theme, mode);
  return {
    version: 1,
    name: customTheme?.name ?? preset?.label ?? "System",
    mode,
    colors: Object.fromEntries(UI_THEME_COLOR_KEYS.map((key) => [key, colors[key] ?? "#000000"])) as Record<
      UiThemeColorKey,
      string
    >,
  };
}

export function parseUiThemeFile(raw: string): UiCustomTheme | null {
  if (raw.length > 256_000) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (
      record.version !== 1 ||
      typeof record.name !== "string" ||
      !record.name.trim() ||
      (record.mode !== "light" && record.mode !== "dark")
    )
      return null;
    if (!record.colors || typeof record.colors !== "object" || Array.isArray(record.colors)) return null;
    const source = record.colors as Record<string, unknown>;
    const colors = {} as Record<UiThemeColorKey, string>;
    for (const key of UI_THEME_COLOR_KEYS) {
      const color = source[key];
      if (typeof color !== "string" || !color.trim() || !isSupportedCssColor(color)) return null;
      colors[key] = color.trim();
    }
    return { name: record.name.trim().slice(0, 60), mode: record.mode, colors };
  } catch {
    return null;
  }
}

function isSupportedCssColor(value: string): boolean {
  if (typeof CSS !== "undefined" && typeof CSS.supports === "function") {
    return CSS.supports("color", value);
  }
  if (typeof document === "undefined") return /^#[\da-f]{3,8}$/i.test(value);
  const probe = document.createElement("span");
  probe.style.color = value;
  return probe.style.color !== "";
}

export function applyUiTheme(theme: UiTheme, mode: "light" | "dark"): void {
  const colors = getUiThemeColorsForTheme(theme, mode);

  for (const key of UI_THEME_COLOR_KEYS) {
    const value = colors[key]?.trim();
    if (value) {
      document.documentElement.style.setProperty(`--color-${key}`, value);
    } else {
      document.documentElement.style.removeProperty(`--color-${key}`);
    }
  }
}
