import { useTranslation } from "react-i18next";
import {
  DEFAULT_CHAT_FONT_SIZE,
  DEFAULT_EXPLORER_FONT_SIZE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_UI_FONT_SIZE,
  DEFAULT_UI_ZOOM,
  getUiThemeMode,
  useUiPreferences,
} from "@/app/ui-preferences";
import {
  TypographyCard,
  UiPreferencesCard,
  WorkbenchBackgroundCard,
} from "@/components/c-pattern/settings/SettingsCards";

export function AppearancePage() {
  const { t } = useTranslation("settings");
  const { preferences, update } = useUiPreferences();

  return (
    <div className="space-y-6">
      <h2 className="text-3xl font-semibold tracking-tight">{t("settings:appearance")}</h2>
      <UiPreferencesCard
        customThemes={preferences.theme.customThemes ?? {}}
        customThemeName={preferences.theme.customThemeName}
        mode={getUiThemeMode(preferences.theme)}
        onCustomThemeDelete={(name) => {
          const customThemes = { ...preferences.theme.customThemes };
          delete customThemes[name];
          const deletingActiveTheme =
            preferences.theme.preset === "custom" && preferences.theme.customThemeName === name;
          update({
            theme: {
              ...preferences.theme,
              ...(Object.keys(customThemes).length > 0 ? { customThemes } : { customThemes: undefined }),
              preset: deletingActiveTheme ? "system" : (preferences.theme.preset ?? "system"),
              customThemeName: deletingActiveTheme ? undefined : preferences.theme.customThemeName,
              colors: deletingActiveTheme ? {} : preferences.theme.colors,
            },
          });
        }}
        onCustomThemeSelect={(name) =>
          update({ theme: { ...preferences.theme, preset: "custom", customThemeName: name, colors: {} } })
        }
        onThemeImport={(custom) =>
          update({
            theme: {
              ...preferences.theme,
              preset: "custom",
              customThemeName: custom.name,
              customThemes: { ...preferences.theme.customThemes, [custom.name]: custom },
              colors: {},
            },
          })
        }
        onThemePresetChange={(preset) =>
          update({ theme: { ...preferences.theme, preset, customThemeName: undefined, colors: {} } })
        }
        preset={preferences.theme.preset ?? "system"}
        theme={preferences.theme}
      />
      <WorkbenchBackgroundCard
        imagePath={preferences.workbenchBackgroundImagePath}
        onImagePathChange={(workbenchBackgroundImagePath) => update({ workbenchBackgroundImagePath })}
      />
      <TypographyCard
        chatFontFamily={preferences.chatFontFamily}
        chatFontSize={preferences.chatFontSize}
        explorerFontSize={preferences.explorerFontSize}
        onChatFontFamilyChange={(chatFontFamily) => update({ chatFontFamily })}
        onChatFontSizeChange={(chatFontSize) => update({ chatFontSize })}
        onExplorerFontSizeChange={(explorerFontSize) => update({ explorerFontSize })}
        onReset={() =>
          update({
            chatFontFamily: DEFAULT_FONT_FAMILY,
            chatFontSize: DEFAULT_CHAT_FONT_SIZE,
            explorerFontSize: DEFAULT_EXPLORER_FONT_SIZE,
            uiFontFamily: DEFAULT_FONT_FAMILY,
            uiFontSize: DEFAULT_UI_FONT_SIZE,
            uiZoom: DEFAULT_UI_ZOOM,
          })
        }
        onUiFontFamilyChange={(uiFontFamily) => update({ uiFontFamily })}
        onUiFontSizeChange={(uiFontSize) => update({ uiFontSize })}
        uiFontFamily={preferences.uiFontFamily}
        uiFontSize={preferences.uiFontSize}
        uiZoom={preferences.uiZoom}
        onUiZoomChange={(uiZoom) => update({ uiZoom })}
      />
    </div>
  );
}
