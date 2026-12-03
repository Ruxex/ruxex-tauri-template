import type { ProviderInstructionDelivery } from "@/platform/native";

const GOAL_WORKFLOW_INSTRUCTIONS = `Workflow:
- Begin every new chat by understanding the user's request. If project or environment context is needed to define a sound goal, inspect that context first.
- Propose one concise goal and concrete completion criteria, then wait for the user's explicit confirmation. If the user's stated goal and criteria are sufficient and aligned, adopt them as written. If they have gaps, are overbroad, or conflict, explain the gap and ask for confirmation of a minimal clarification or revised proposal.
- Before explicit confirmation, do not intentionally modify deliverables, perform the requested task, or create/activate a Ruxex Goal. Read-only research is allowed when needed.
- After confirmation, create an active Ruxex Goal whose objective includes the confirmed goal and criteria, then pursue it.
- Follow this workflow while preserving unrelated user-defined instructions, role, domain, and style.`;

const COMPLETION_REVIEW_INSTRUCTIONS = `At apparent completion, start a fresh Ruxex subagent to review the result against the confirmed criteria and inspect the same work product. The reviewer must not edit. Prefer read-only tools or role when available; otherwise state the no-edit constraint clearly. If the review fails, keep the Goal active, address the findings, and request another review. Do not mark the Goal complete until the reviewer passes. If review cannot run or execution is blocked, leave the Goal non-complete and report why.`;

const HIGH_REASONING_EFFORT_INSTRUCTIONS = `Pursue the Goal with the selected model's highest explicitly supported reasoning effort. Do not change the selected model. If no reasoning setting is available, leave the model default unchanged.`;

export const GOBLIN_INSTRUCTIONS = [
  GOAL_WORKFLOW_INSTRUCTIONS,
  HIGH_REASONING_EFFORT_INSTRUCTIONS,
  COMPLETION_REVIEW_INSTRUCTIONS,
].join("\n\n");

export function composeGoblinThreadInstructions(
  savedPrompt: string,
  delivery: ProviderInstructionDelivery,
  existingDeveloperInstructions: string | null | undefined,
  settings: {
    additionalInstructions: boolean;
    reviewOnCompletion: boolean;
    highReasoningEffort: boolean;
  },
): { baseInstructions?: string; developerInstructions?: string | null } {
  const selectedInstructions = [
    settings.additionalInstructions ? GOAL_WORKFLOW_INSTRUCTIONS : null,
    settings.highReasoningEffort ? HIGH_REASONING_EFFORT_INSTRUCTIONS : null,
    settings.reviewOnCompletion ? COMPLETION_REVIEW_INSTRUCTIONS : null,
  ].filter((instruction): instruction is string => instruction !== null);
  const base = savedPrompt;

  if (selectedInstructions.length === 0) {
    return {
      ...(base ? { baseInstructions: base } : {}),
      ...(existingDeveloperInstructions === undefined ? {} : { developerInstructions: existingDeveloperInstructions }),
    };
  }

  if (delivery === "developerMessage") {
    const developerInstructions = [existingDeveloperInstructions?.trim(), ...selectedInstructions]
      .filter(Boolean)
      .join("\n\n");
    return {
      ...(base ? { baseInstructions: base } : {}),
      developerInstructions,
    };
  }

  const section = `--- Workflow instructions ---\n${selectedInstructions.join("\n\n")}\n--- End workflow instructions ---`;
  return {
    baseInstructions: base ? `${base}\n\n${section}` : section,
    ...(existingDeveloperInstructions === undefined ? {} : { developerInstructions: existingDeveloperInstructions }),
  };
}
