import { useTranslation } from "react-i18next";

import { GitHubCliPathCard } from "@/components/c-pattern/settings/GitHubCliPathCard";
import { GoblinModeCard, SystemPromptCard } from "@/components/c-pattern/settings/SettingsCards";

export function BehaviorSettingsPage() {
  const { t } = useTranslation("navigation");

  return (
    <div className="space-y-6">
      <h2 className="text-3xl font-semibold tracking-tight">{t("navigation:behavior")}</h2>
      <SystemPromptCard headingLevel={3} />
      <GoblinModeCard headingLevel={3} />
      <GitHubCliPathCard />
    </div>
  );
}
