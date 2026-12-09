import type { Story } from "@ruxex/component-catalog";
import { useState } from "react";
import { GoblinModeCardView, type GoblinModeCardViewProps } from "./GoblinModeCardView";

export default { title: "C Pattern / Settings / Goblin Mode Card" };

function Example({
  idPrefix,
  desktop = true,
  unavailable = false,
}: {
  idPrefix: string;
  desktop?: boolean;
  unavailable?: boolean;
}) {
  const [goblin, setGoblin] = useState<GoblinModeCardViewProps["goblin"]>({
    forceFullAccess: true,
    devInstructions: true,
    highReasoningEffort: true,
    defaultSkillModes: {},
    isLoading: false,
    loadError: null,
    saveError: null,
  });
  const [goblinEffects, setGoblinEffects] = useState(false);
  return (
    <GoblinModeCardView
      idPrefix={idPrefix}
      goblin={goblin}
      preferences={{ goblinEffects }}
      updateUiPreferences={({ goblinEffects: next }) => setGoblinEffects(next)}
      isDesktopApp={desktop}
      executionSettingsDisabled={!desktop}
      defaultSkills={[]}
      defaultSkillsLoading={false}
      defaultSkillsUnavailable={unavailable}
      updateGoblinSetting={async (patch) => setGoblin((current) => ({ ...current, ...patch }))}
    />
  );
}

export const Desktop: Story = () => <Example idPrefix="catalog-desktop-" />;
export const Browser: Story = () => <Example idPrefix="catalog-browser-" desktop={false} />;
export const UnavailableSkills: Story = () => <Example idPrefix="catalog-unavailable-" unavailable />;
