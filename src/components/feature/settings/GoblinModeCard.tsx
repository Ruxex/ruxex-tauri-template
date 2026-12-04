import { QuestionMarkCircleIcon } from "@heroicons/react/24/outline";
import { BugAntIcon } from "@heroicons/react/24/solid";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { useGoblinSettings } from "@/app/goblin-mode";
import { useUiPreferences } from "@/app/ui-preferences";
import { useSkillsList } from "@/app-server/hooks";
import { useAppServerStatus } from "@/app-server/runtime-queries";
import type { GoblinDefaultSkillMode } from "@/platform/native";
import { getDesktopUiPolicy } from "@/platform/skill-policy";
import type { v2 } from "@/protocol";
import { SettingsPanel } from "./SettingsPanel";

function isWithinSkillRoot(path: string, root: string) {
  const normalizedPath = path.replaceAll("\\", "/").replace(/\/+$/, "");
  const normalizedRoot = root.replaceAll("\\", "/").replace(/\/+$/, "");
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`);
}

function skillDisplayName(skill: v2.SkillMetadata) {
  return skill.interface?.displayName?.trim() || skill.name;
}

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
  const appServer = useAppServerStatus();
  const skills = useSkillsList({}, isDesktopApp);
  const [defaultSkillRoots, setDefaultSkillRoots] = useState<string[]>([]);
  const [systemSkillRoots, setSystemSkillRoots] = useState<string[]>([]);
  const [skillRootsLoaded, setSkillRootsLoaded] = useState(false);
  const [skillRootsError, setSkillRootsError] = useState(false);
  const executionSettingsDisabled =
    !isDesktopApp || goblin.isLoading || Boolean(goblin.loadError) || goblin.isUpdating;

  useEffect(() => {
    let cancelled = false;
    if (!isDesktopApp) {
      setSkillRootsLoaded(true);
      return () => {
        cancelled = true;
      };
    }

    void getDesktopUiPolicy()
      .then((policy) => {
        if (!cancelled) {
          setDefaultSkillRoots(policy.defaultSkillRoots ?? []);
          setSystemSkillRoots(policy.systemSkillRoots ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) setSkillRootsError(true);
      })
      .finally(() => {
        if (!cancelled) setSkillRootsLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isDesktopApp]);

  const defaultRoots = [...defaultSkillRoots, ...systemSkillRoots];
  const defaultSkills = (skills.data?.data ?? [])
    .flatMap((entry) => entry.skills)
    .filter((skill) => defaultRoots.some((root) => isWithinSkillRoot(skill.path, root)))
    .sort((left, right) => left.name.localeCompare(right.name));
  const defaultSkillsLoading = isDesktopApp && (!skillRootsLoaded || (appServer.isLoading && !skills.data));
  const defaultSkillsUnavailable =
    isDesktopApp &&
    (skillRootsError ||
      Boolean(appServer.error) ||
      Boolean(skills.error) ||
      (!appServer.isLoading && !appServer.data));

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
      icon={BugAntIcon}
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
      <details className="border-t border-base-300">
        <summary className="cursor-pointer px-5 py-4 font-medium">{t("settings:goblinDefaultSkills")}</summary>
        <div className="border-t border-base-300">
          <p className="px-5 py-3 text-sm text-base-content/70">{t("settings:goblinDefaultSkillsDescription")}</p>
          {defaultSkillsLoading && (
            <p className="px-5 pb-3 text-sm text-base-content/70" role="status">
              {t("settings:goblinDefaultSkillsLoading")}
            </p>
          )}
          {defaultSkillsUnavailable && (
            <p className="px-5 pb-3 text-sm text-error" role="alert">
              {t("settings:goblinDefaultSkillsUnavailable")}
            </p>
          )}
          {!defaultSkillsLoading && !defaultSkillsUnavailable && defaultSkills.length === 0 && (
            <p className="px-5 pb-3 text-sm text-base-content/70">{t("settings:goblinDefaultSkillsEmpty")}</p>
          )}
          {!defaultSkillsLoading && !defaultSkillsUnavailable && defaultSkills.length > 0 && (
            <div className="divide-y divide-base-300">
              {defaultSkills.map((skill, index) => {
                const id = `goblin-skill-mode-${index}`;
                const mode = goblin.defaultSkillModes[skill.name] ?? "inherit";
                return (
                  <label
                    className="grid grid-cols-[minmax(0,1fr)_minmax(9rem,12rem)] items-center gap-4 px-5 py-3"
                    htmlFor={id}
                    key={skill.path}
                  >
                    <span className="min-w-0 font-medium">{skillDisplayName(skill)}</span>
                    <select
                      className="select select-bordered select-sm w-full"
                      disabled={executionSettingsDisabled}
                      id={id}
                      name={id}
                      onChange={(event) => {
                        const defaultSkillModes = {
                          ...goblin.defaultSkillModes,
                          [skill.name]: event.target.value as GoblinDefaultSkillMode,
                        };
                        void updateGoblinSetting({ defaultSkillModes });
                      }}
                      value={mode}
                    >
                      <option value="forceOn">{t("settings:goblinSkillForceOn")}</option>
                      <option value="inherit">{t("settings:goblinSkillInherit")}</option>
                      <option value="forceOff">{t("settings:goblinSkillForceOff")}</option>
                    </select>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </details>
    </SettingsPanel>
  );
}
