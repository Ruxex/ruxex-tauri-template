import { isTauri } from "@tauri-apps/api/core";
import { QuestionMarkCircleIcon } from "@heroicons/react/24/outline";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { useGoblinSettings } from "@/app/goblin-mode";
import { useUiPreferences } from "@/app/ui-preferences";
import { SettingsPanel } from "./SettingsPanel";

function GoblinModeHelp() {
  const { t } = useTranslation("navigation");
  const helpId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const description = t("goblinModeDescription");

  return (
    <button
      aria-controls={helpId}
      aria-describedby={helpId}
      aria-expanded={isOpen}
      aria-label={t("goblinModeHelpLabel")}
      className="btn btn-ghost btn-xs btn-circle relative size-6 min-h-6 shrink-0 p-0 text-base-content/70 hover:text-primary"
      onBlur={(event) => {
        if (!event.currentTarget.matches(":hover")) {
          setIsOpen(false);
          setIsDismissed(false);
        }
      }}
      onClick={() => {
        setIsOpen(true);
        setIsDismissed(false);
      }}
      onFocus={() => {
        if (!isDismissed) setIsOpen(true);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && isOpen) {
          event.preventDefault();
          event.stopPropagation();
          setIsOpen(false);
          setIsDismissed(true);
        }
      }}
      onMouseEnter={() => {
        if (!isDismissed) setIsOpen(true);
      }}
      onMouseLeave={() => {
        setIsOpen(false);
        setIsDismissed(false);
      }}
      type="button"
    >
      <QuestionMarkCircleIcon aria-hidden="true" className="size-4" />
      <span
        className={`absolute left-full top-1/2 z-50 ml-2 w-64 max-w-[calc(100vw_-_2rem)] -translate-y-1/2 rounded-box border border-base-300 bg-neutral px-3 py-2 text-sm font-normal leading-snug text-neutral-content shadow-lg ${isOpen ? "visible opacity-100" : "invisible opacity-0"}`}
        id={helpId}
        role="tooltip"
      >
        {description}
      </span>
    </button>
  );
}

function ToggleSettingRow({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-4">
      <label className="label-text min-w-0 cursor-pointer font-medium" htmlFor={id}>
        {label}
      </label>
      <input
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

export function GoblinModeCard({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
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
    <SettingsPanel
      allowOverflow
      decoration={
        <img
          alt=""
          className="absolute inset-0 size-full object-contain opacity-[0.08]"
          height={192}
          src="/branding/goblin-mode-on.svg"
          width={192}
        />
      }
      headingLevel={headingLevel}
      iconNode={
        <img
          alt=""
          aria-hidden="true"
          className="size-6 object-contain"
          height={24}
          src="/branding/goblin-mode-on.svg"
          width={24}
        />
      }
      title={t("navigation:goblinModeSettings")}
      titleAddon={<GoblinModeHelp />}
    >
      {!isDesktopApp && (
        <p className="px-5 pb-3 text-sm text-base-content/80">{t("settings:goblinSettingsDesktopOnly")}</p>
      )}
      {goblin.loadError && (
        <p className="px-5 pb-3 text-sm text-error" role="alert">
          {t("settings:goblinSettingsLoadError")}
        </p>
      )}
      {goblin.saveError && (
        <p className="px-5 pb-3 text-sm text-error" role="alert">
          {t("settings:goblinSettingsSaveError")}
        </p>
      )}
      {goblin.isLoading && (
        <p className="px-5 pb-3 text-sm text-base-content/80" role="status">
          {t("settings:goblinSettingsLoading")}
        </p>
      )}
      <div className="divide-y divide-base-300">
        <ToggleSettingRow
          checked={goblin.forceFullAccess}
          disabled={executionSettingsDisabled}
          id="goblin-force-full-access"
          label={t("settings:goblinForceFullAccess")}
          onChange={(checked) => void updateGoblinSetting({ forceFullAccess: checked })}
        />
        <ToggleSettingRow
          checked={goblin.devInstructions}
          disabled={executionSettingsDisabled}
          id="goblin-dev-instructions"
          label={t("settings:goblinDevInstructions")}
          onChange={(checked) => void updateGoblinSetting({ devInstructions: checked })}
        />
        <ToggleSettingRow
          checked={goblin.highReasoningEffort}
          disabled={executionSettingsDisabled}
          id="goblin-high-reasoning-effort"
          label={t("settings:goblinHighReasoningEffort")}
          onChange={(checked) => void updateGoblinSetting({ highReasoningEffort: checked })}
        />
        <ToggleSettingRow
          checked={preferences.goblinEffects}
          disabled={false}
          id="settings-goblin-effects"
          label={t("settings:goblinEffects")}
          onChange={(goblinEffects) => updateUiPreferences({ goblinEffects })}
        />
      </div>
    </SettingsPanel>
  );
}
