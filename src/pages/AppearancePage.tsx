import { useTranslation } from "react-i18next";
import {
  DEFAULT_CHAT_FONT_SIZE,
  DEFAULT_FONT_FAMILY,
  DEFAULT_UI_FONT_SIZE,
  DEFAULT_UI_ZOOM,
  useUiPreferences,
} from "@/app/ui-preferences";
import {
  ThemeColorsCard,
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
        onThemePresetChange={(preset) => update({ theme: { ...preferences.theme, preset, colors: {} } })}
        preset={preferences.theme.preset ?? "system"}
      />
      <ThemeColorsCard
        colors={preferences.theme.colors ?? {}}
        onReset={() => update({ theme: { ...preferences.theme, colors: {} } })}
        onColorChange={(key, value) => {
          const colors = { ...(preferences.theme.colors ?? {}) };
          if (value.trim()) {
            colors[key] = value;
          } else {
            delete colors[key];
          }
          update({ theme: { ...preferences.theme, colors } });
        }}
        preset={preferences.theme.preset ?? "system"}
      />
      <WorkbenchBackgroundCard
        imagePath={preferences.workbenchBackgroundImagePath}
        onImagePathChange={(workbenchBackgroundImagePath) => update({ workbenchBackgroundImagePath })}
      />
      <TypographyCard
        chatFontFamily={preferences.chatFontFamily}
        chatFontSize={preferences.chatFontSize}
        onChatFontFamilyChange={(chatFontFamily) => update({ chatFontFamily })}
        onChatFontSizeChange={(chatFontSize) => update({ chatFontSize })}
        onReset={() =>
          update({
            chatFontFamily: DEFAULT_FONT_FAMILY,
            chatFontSize: DEFAULT_CHAT_FONT_SIZE,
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
