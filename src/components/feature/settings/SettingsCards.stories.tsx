import { InformationCircleIcon } from "@heroicons/react/24/outline";
import type { Story } from "@ladle/react";

import {
  AppServerCard,
  CapabilitiesCard,
  LanguageCard,
  NotificationsCard,
  ProviderAccountCard,
  QuickPanelCard,
  RuntimeSummary,
  SettingRow,
  SettingsPanel,
  ThemeColorsCard,
  TypographyCard,
  UiPreferencesCard,
} from "./SettingsCards";

export default { title: "Feature / Settings / Settings Cards" };

export const SettingsPanelState: Story = () => (
  <SettingsPanel icon={InformationCircleIcon} title="Catalog panel">
    <SettingRow label="Status">
      <span className="text-success">Ready</span>
    </SettingRow>
  </SettingsPanel>
);

export const AppServer: Story = () => (
  <AppServerCard
    appServerVersion="1.0.0"
    connected
    daemon={{
      managedRuxexPath: "/workspace/.ruxex",
      socketPath: "/tmp/ruxex.sock",
      status: "running",
    }}
    isAvailable
    isFetching={false}
    isPending={false}
    isRefreshing={false}
    isUpdatePending={false}
    onAction={() => undefined}
    onReconnect={() => undefined}
    onRefresh={() => undefined}
    onUpdate={() => undefined}
    resynchronizing={false}
  />
);

export const ProviderAccount: Story = () => (
  <ProviderAccountCard
    account="catalog@example.com"
    authStatus="authenticated"
    dataDirectory="/home/example/.ruxex_desktop"
    provider="Example Provider"
  />
);

export const Capabilities: Story = () => (
  <CapabilitiesCard
    capabilities={{
      modelListing: true,
      streaming: true,
      webSearch: false,
      interactiveLogin: "Unsupported",
    }}
  />
);

export const Runtime: Story = () => <RuntimeSummary modelCount={4} permissionCount={3} rateLimitName="Standard" />;

export const Language: Story = () => <LanguageCard language="en" onLanguageChange={() => undefined} />;

export const Notifications: Story = () => (
  <NotificationsCard
    enabled
    sound="universfield-notification"
    onSoundChange={() => undefined}
    onEnabledChange={() => undefined}
  />
);

export const QuickPanel: Story = () => (
  <QuickPanelCard
    defaultShortcut="Ctrl+Shift+Space"
    disabled={false}
    isLoading={false}
    onReset={() => undefined}
    onSave={() => undefined}
    onShortcutKeyDown={() => undefined}
    shortcut="Ctrl+Shift+Space"
    waylandNotice="Global shortcuts may require desktop permissions."
  />
);

export const Interface: Story = () => <UiPreferencesCard onThemePresetChange={() => undefined} preset="system" />;

export const Typography: Story = () => (
  <TypographyCard
    chatFontFamily="system-ui"
    chatFontSize={14}
    onChatFontFamilyChange={() => undefined}
    onChatFontSizeChange={() => undefined}
    onReset={() => undefined}
    onUiFontFamilyChange={() => undefined}
    onUiFontSizeChange={() => undefined}
    onUiZoomChange={() => undefined}
    uiFontFamily="system-ui"
    uiFontSize={14}
    uiZoom={100}
  />
);

export const ThemeColors: Story = () => (
  <ThemeColorsCard colors={{ primary: "oklch(57% 0.22 255)" }} onColorChange={() => undefined} />
);
