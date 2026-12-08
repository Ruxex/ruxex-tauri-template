import { useGoblinModeCard } from "@/app/useGoblinModeCard";
import { GoblinModeCardView } from "./GoblinModeCardView";

export function GoblinModeCard({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const state = useGoblinModeCard();
  return <GoblinModeCardView headingLevel={headingLevel} {...state} />;
}
