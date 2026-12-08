import { useSystemPrompt } from "@/app/useSystemPrompt";
import { SystemPromptCardView } from "./SystemPromptCardView";

export function SystemPromptCard({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const state = useSystemPrompt();
  return <SystemPromptCardView headingLevel={headingLevel} {...state} />;
}
