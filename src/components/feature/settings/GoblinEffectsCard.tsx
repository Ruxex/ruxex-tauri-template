import { useTranslation } from "react-i18next";

import { FormFieldRow } from "@/components/base/common/FormFieldRow";
import { SettingsPanel } from "./SettingsPanel";

export function GoblinEffectsCard({
  enabled,
  onEnabledChange,
}: {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslation("settings");

  return (
    <SettingsPanel title={t("settings:goblinAppearanceTitle")}>
      <div className="text-sm">
        <FormFieldRow controlId="settings-goblin-effects" label={t("settings:goblinEffects")}>
          <input
            aria-describedby="settings-goblin-effects-description"
            className="toggle justify-self-end"
            checked={enabled}
            id="settings-goblin-effects"
            name="settings-goblin-effects"
            onChange={(event) => onEnabledChange(event.target.checked)}
            type="checkbox"
          />
        </FormFieldRow>
        <p className="px-5 pb-4 text-sm text-base-content/80" id="settings-goblin-effects-description">
          {t("settings:goblinEffectsDescription")}
        </p>
      </div>
    </SettingsPanel>
  );
}
