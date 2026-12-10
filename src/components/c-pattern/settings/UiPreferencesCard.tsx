import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { CheckIcon, InformationCircleIcon } from "@heroicons/react/16/solid";
import { PaintBrushIcon } from "@heroicons/react/20/solid";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { UiCustomTheme, UiTheme, UiThemePreset, UiThemePresetId, UiThemeSelectionId } from "@/app/ui-preferences";
import {
  getUiThemePresetMode,
  getUiThemePresetPreview,
  getUiThemePresetPreviewFromColors,
  UI_THEME_PRESETS,
} from "@/app/ui-preferences";
import { SettingsPanel } from "../../a-element/settings/SettingsPanel";
import { ThemeFileControls } from "./ThemeFileCard";

type UiPreferencesCardProps = {
  preset: UiThemeSelectionId;
  customThemes?: Record<string, UiCustomTheme>;
  customThemeName?: string;
  mode?: "light" | "dark";
  onCustomThemeDelete?: (name: string) => void;
  onCustomThemeSelect?: (name: string) => void;
  onThemeImport?: (theme: UiCustomTheme) => void;
  onThemePresetChange: (preset: UiThemePresetId) => void;
  theme?: UiTheme;
};

type CustomThemeOption = {
  kind: "custom";
  name: string;
  mode: "light" | "dark";
  colors: UiCustomTheme["colors"];
};

type BuiltInThemeOption = {
  kind: "builtin";
  preset: UiThemePreset;
};

type ThemeOption = CustomThemeOption | BuiltInThemeOption;

export function UiPreferencesCard({
  customThemes = {},
  customThemeName,
  mode,
  onCustomThemeDelete = () => undefined,
  onCustomThemeSelect = () => undefined,
  onThemeImport,
  onThemePresetChange,
  preset,
  theme,
}: UiPreferencesCardProps) {
  const { t } = useTranslation("settings");
  const selectorId = useId();
  const presetSelectorRef = useRef<HTMLDetailsElement>(null);
  const brandName = t("common:brandName");
  const attributionId = `${selectorId}-theme-preset-attribution`;
  const customSectionId = `${selectorId}-custom-theme-options`;
  const builtInSectionId = `${selectorId}-builtin-theme-options`;

  useEffect(() => {
    const closeOnOutsidePointerDown = (event: PointerEvent) => {
      const selector = presetSelectorRef.current;
      if (selector?.open && event.target instanceof Node && !selector.contains(event.target)) {
        selector.open = false;
      }
    };

    document.addEventListener("pointerdown", closeOnOutsidePointerDown);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointerDown);
  }, []);

  const getPresetLabel = (option: UiThemePreset) => {
    switch (option.id) {
      case "ruxex-light":
        return t("settings:themePresetRuxexLight", { brandName });
      case "ruxex-dark":
        return t("settings:themePresetRuxexDark", { brandName });
      case "ruxex-ink-mint":
        return t("settings:themePresetRuxexInkMint", { brandName });
      default:
        return option.label;
    }
  };
  const customOptions: CustomThemeOption[] = Object.values(customThemes).map((custom) => ({
    kind: "custom",
    name: custom.name,
    mode: custom.mode,
    colors: custom.colors,
  }));
  const builtInOptions: BuiltInThemeOption[] = UI_THEME_PRESETS.map((themePreset) => ({
    kind: "builtin",
    preset: themePreset,
  }));
  const selectedPreset: ThemeOption =
    preset === "custom" && customThemeName
      ? (customOptions.find((option) => option.name === customThemeName) ?? builtInOptions[0])
      : (builtInOptions.find((option) => option.preset.id === preset) ?? builtInOptions[0]);

  const getOptionLabel = (option: ThemeOption) => {
    if (option.kind === "custom") return option.name;
    if (option.preset.id === "system") return t("settings:system");
    return getPresetLabel(option.preset);
  };

  const renderThemeOption = (option: ThemeOption) => {
    const optionLabel = getOptionLabel(option);
    const selected =
      option.kind === "custom" ? preset === "custom" && customThemeName === option.name : preset === option.preset.id;

    return (
      <button
        aria-label={optionLabel}
        aria-pressed={selected}
        className={`flex min-h-32 flex-col justify-between gap-1.5 rounded-lg border border-transparent p-2 text-left text-xs transition-colors hover:border-primary/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${selected ? "bg-base-200 ring-2 ring-primary/40" : "bg-base-200"}`}
        key={option.kind === "custom" ? option.name : option.preset.id}
        title={optionLabel}
        type="button"
        onClick={(event) => {
          if (option.kind === "custom") onCustomThemeSelect(option.name);
          else onThemePresetChange(option.preset.id);
          event.currentTarget.closest("details")?.removeAttribute("open");
        }}
      >
        <ThemePresetPreview preset={option} />
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0 truncate font-medium leading-tight">{optionLabel}</span>
          {selected && (
            <span
              aria-hidden="true"
              data-theme-selected
              className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-content"
            >
              <CheckIcon className="size-3" />
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <SettingsPanel allowOverflow icon={PaintBrushIcon} title={t("settings:interface")}>
      <div className="text-sm">
        <div className="px-5 py-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <details
              data-testid="theme-preset-selector"
              className="group relative z-50 min-w-0 flex-1"
              ref={presetSelectorRef}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-box border border-base-300 bg-base-100 p-3 transition-colors hover:border-primary/60 hover:bg-base-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                <span className="min-w-0">
                  <span className="sr-only">{t("settings:themePreset")}</span>
                  <span className="block truncate font-medium">{getOptionLabel(selectedPreset)}</span>
                </span>
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-5 shrink-0 transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="absolute left-0 right-0 top-full z-[60] mt-3 max-h-[min(70vh,32rem)] overflow-y-auto rounded-box border border-base-300 bg-base-200 p-3 shadow-xl">
                <fieldset
                  aria-label={t("settings:themePresetOptions")}
                  aria-describedby={attributionId}
                  className="space-y-4"
                >
                  <legend className="sr-only">{t("settings:themePresetOptions")}</legend>
                  <p
                    className="flex items-start gap-1.5 rounded-md border border-base-300 bg-base-200 px-2 py-1.5 text-xs leading-relaxed text-base-content/70"
                    id={attributionId}
                  >
                    <InformationCircleIcon
                      aria-hidden="true"
                      className="mt-0.5 size-3.5 shrink-0 text-base-content/55"
                    />
                    {t("settings:themeAttribution", { brandName })}
                  </p>
                  {customOptions.length > 0 && (
                    <section className="space-y-2" aria-labelledby={customSectionId}>
                      <h3 className="text-xs font-semibold text-base-content/70" id={customSectionId}>
                        {t("settings:customThemes")}
                      </h3>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {customOptions.map(renderThemeOption)}
                      </div>
                    </section>
                  )}
                  <section className="space-y-2" aria-labelledby={builtInSectionId}>
                    <h3 className="text-xs font-semibold text-base-content/70" id={builtInSectionId}>
                      {t("settings:builtInThemes")}
                    </h3>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {builtInOptions.map(renderThemeOption)}
                    </div>
                  </section>
                </fieldset>
              </div>
            </details>
            <div className="w-full shrink-0 sm:w-36" data-current-theme-preview>
              <ThemePresetPreview preset={selectedPreset} />
            </div>
          </div>
        </div>
        {mode && onThemeImport && theme && (
          <ThemeFileControls
            customThemes={customThemes}
            mode={mode}
            onDelete={onCustomThemeDelete}
            onImport={onThemeImport}
            theme={theme}
          />
        )}
      </div>
    </SettingsPanel>
  );
}

function ThemePresetPreview({ preset }: { preset: ThemeOption }) {
  if (preset.kind === "custom") {
    return (
      <span
        aria-hidden="true"
        className="block overflow-hidden rounded-md border border-black/10 shadow-sm"
        data-theme-preview-panel
      >
        <ThemePreviewPanel mode={preset.mode} colors={preset.colors} />
      </span>
    );
  }

  if (getUiThemePresetMode(preset.preset.id) === "system") {
    return (
      <span
        aria-hidden="true"
        className="grid grid-cols-2 overflow-hidden rounded-md border border-black/10 shadow-sm"
        data-theme-preview-panel
      >
        <ThemePreviewPanel mode="light" preset={preset.preset} />
        <ThemePreviewPanel mode="dark" preset={preset.preset} />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="block overflow-hidden rounded-md border border-black/10 shadow-sm"
      data-theme-preview-panel
    >
      <ThemePreviewPanel
        mode={getUiThemePresetMode(preset.preset.id) === "dark" ? "dark" : "light"}
        preset={preset.preset}
      />
    </span>
  );
}

function ThemePreviewPanel({
  mode,
  preset,
  colors: colorOverrides,
}: {
  mode: "light" | "dark";
  preset?: UiThemePreset;
  colors?: UiCustomTheme["colors"];
}) {
  const { t } = useTranslation("settings");
  const colors = colorOverrides
    ? getUiThemePresetPreviewFromColors(colorOverrides)
    : getUiThemePresetPreview(preset ?? UI_THEME_PRESETS[0], mode);

  return (
    <span aria-hidden="true" className="block p-2" style={{ backgroundColor: colors.background, color: colors.text }}>
      <span
        className="mb-1.5 flex items-center justify-between rounded-sm px-1.5 py-1"
        data-theme-preview-header
        style={{ backgroundColor: colors.surface }}
      >
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ backgroundColor: colors.accent }} />
          <span className="h-1.5 w-10 rounded-full opacity-70" style={{ backgroundColor: colors.muted }} />
        </span>
        <span className="h-1.5 w-5 rounded-full" style={{ backgroundColor: colors.secondary }} />
      </span>
      <span className="block rounded-sm p-1.5" style={{ backgroundColor: colors.card }}>
        <span className="mb-1.5 flex justify-end" data-theme-preview-message>
          <span className="h-2.5 w-2/3 rounded-md rounded-br-sm" style={{ backgroundColor: colors.primary }} />
        </span>
        <span className="mb-1.5 flex" data-theme-preview-message>
          <span className="h-3.5 w-3/4 rounded-md rounded-bl-sm" style={{ backgroundColor: colors.surface }} />
        </span>
        <span
          className="flex items-center gap-1 rounded-md px-1.5 py-1"
          data-theme-preview-composer
          style={{ backgroundColor: colors.surface }}
        >
          <span className="size-1.5 rounded-full" style={{ backgroundColor: colors.muted }} />
          <span className="h-1.5 flex-1 rounded-full opacity-55" style={{ backgroundColor: colors.muted }} />
          <span
            className="size-3.5 rounded-sm"
            data-theme-preview-send
            style={{
              backgroundColor: colors.primary,
              color: colors.primaryContent,
            }}
          >
            <span className="sr-only">{t("settings:send")}</span>
          </span>
        </span>
      </span>
    </span>
  );
}
