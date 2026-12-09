import type { Story } from "@ruxex/component-catalog";
import { UiPreferencesCard } from "./UiPreferencesCard";

export default { title: "C Pattern / Settings / UI Preferences Card" };

export const SystemTheme: Story = () => (
  <div className="max-w-3xl p-4">
    <UiPreferencesCard preset="system" onThemePresetChange={() => undefined} />
  </div>
);
