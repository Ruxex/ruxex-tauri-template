import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { useGoblinSettings } from "@/app/goblin-mode";
import { useUiPreferences } from "@/app/ui-preferences";
import { useSkillsList } from "@/app-server/hooks";
import { useAppServerStatus } from "@/app-server/runtime-queries";
import { getDesktopUiPolicy } from "@/platform/skill-policy";

function isWithinSkillRoot(path: string, root: string) {
  const normalizedPath = path.replaceAll("\\", "/").replace(/\/+$/, "");
  const normalizedRoot = root.replaceAll("\\", "/").replace(/\/+$/, "");
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`);
}

export function useGoblinModeCard() {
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

  return {
    goblin,
    preferences,
    updateUiPreferences,
    isDesktopApp,
    executionSettingsDisabled,
    defaultSkills,
    defaultSkillsLoading,
    defaultSkillsUnavailable,
    updateGoblinSetting,
  };
}
