import { ShieldCheckIcon, SparklesIcon } from "@heroicons/react/24/outline";
import { isTauri } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";

import { useGoblinSettings } from "@/app/goblin-mode";
import { useUiPreferences } from "@/app/ui-preferences";
import { SettingsPanel } from "@/components/feature/settings/SettingsPanel";
import { GoblinEffectsCard } from "@/components/feature/settings/GoblinEffectsCard";

function ToggleSettingRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4">
      <div className="min-w-0">
        <label className="label-text cursor-pointer font-medium" htmlFor={id}>
          {label}
        </label>
        <p className="mt-1 text-sm text-base-content/80" id={`${id}-description`}>
          {description}
        </p>
      </div>
      <input
        aria-describedby={`${id}-description`}
        checked={checked}
        className="toggle justify-self-end"
        disabled={disabled}
        id={id}
        name={id}
        onChange={(event) => onChange(event.target.checked)}
        type="checkbox"
      />
    </div>
  );
}

export function GoblinSettingsPage() {
  const { t } = useTranslation(["settings", "navigation"]);
  const goblin = useGoblinSettings();
  const { preferences, update: updateUiPreferences } = useUiPreferences();
  const isDesktopApp = isTauri();
  const executionSettingsDisabled =
    !isDesktopApp || goblin.isLoading || Boolean(goblin.loadError) || goblin.isUpdating;

  async function updateGoblinSetting(patch: Parameters<typeof goblin.updateSettings>[0]) {
    try {
      await goblin.updateSettings(patch);
    } catch {
      // The hook rolls the optimistic setting back and exposes the error below.
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-3xl font-semibold tracking-tight">{t("navigation:goblinModeSettings")}</h2>
        <p className="mt-2 text-sm text-base-content/80">{t("settings:goblinSettingsSummary")}</p>
      </div>

      {!isDesktopApp && <p className="text-sm text-base-content/80">{t("settings:goblinSettingsDesktopOnly")}</p>}
      {goblin.loadError && (
        <p className="text-sm text-error" role="alert">
          {t("settings:goblinSettingsLoadError")}
        </p>
      )}
      {goblin.saveError && (
        <p className="text-sm text-error" role="alert">
          {t("settings:goblinSettingsSaveError")}
        </p>
      )}
      {goblin.isLoading && (
        <p className="text-sm text-base-content/80" role="status">
          {t("settings:goblinSettingsLoading")}
        </p>
      )}

      <SettingsPanel icon={ShieldCheckIcon} title={t("settings:goblinPermissionsTitle")}>
        <ToggleSettingRow
          checked={goblin.forceFullAccess}
          description={t("settings:goblinForceFullAccessDescription")}
          disabled={executionSettingsDisabled}
          id="goblin-force-full-access"
          label={t("settings:goblinForceFullAccess")}
          onChange={(checked) => void updateGoblinSetting({ forceFullAccess: checked })}
        />
      </SettingsPanel>

      <SettingsPanel icon={SparklesIcon} title={t("settings:goblinWorkflowTitle")}>
        <ToggleSettingRow
          checked={goblin.additionalInstructions}
          description={t("settings:goblinAdditionalInstructionsDescription")}
          disabled={executionSettingsDisabled}
          id="goblin-additional-instructions"
          label={t("settings:goblinAdditionalInstructions")}
          onChange={(checked) => void updateGoblinSetting({ additionalInstructions: checked })}
        />
        <ToggleSettingRow
          checked={goblin.reviewOnCompletion}
          description={t("settings:goblinReviewOnCompletionDescription")}
          disabled={executionSettingsDisabled}
          id="goblin-review-on-completion"
          label={t("settings:goblinReviewOnCompletion")}
          onChange={(checked) => void updateGoblinSetting({ reviewOnCompletion: checked })}
        />
        <ToggleSettingRow
          checked={goblin.highReasoningEffort}
          description={t("settings:goblinHighReasoningEffortDescription")}
          disabled={executionSettingsDisabled}
          id="goblin-high-reasoning-effort"
          label={t("settings:goblinHighReasoningEffort")}
          onChange={(checked) => void updateGoblinSetting({ highReasoningEffort: checked })}
        />
      </SettingsPanel>

      <GoblinEffectsCard
        enabled={preferences.goblinEffects}
        onEnabledChange={(goblinEffects) => updateUiPreferences({ goblinEffects })}
      />
    </div>
  );
}
