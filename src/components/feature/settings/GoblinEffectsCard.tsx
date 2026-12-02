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
    <SettingsPanel title={t("settings:goblinEffects")}>
      <div className="text-sm">
        <FormFieldRow controlId="settings-goblin-effects" label={t("settings:goblinEffects")}>
          <input
            aria-label={t("settings:goblinEffects")}
            className="toggle justify-self-end"
            checked={enabled}
            id="settings-goblin-effects"
            onChange={(event) => onEnabledChange(event.target.checked)}
            type="checkbox"
          />
        </FormFieldRow>
      </div>
    </SettingsPanel>
  );
}
