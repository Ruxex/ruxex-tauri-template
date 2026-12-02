import type { ProviderInstructionDelivery } from "@/platform/native";

export const GOBLIN_INSTRUCTIONS = `Goblin Mode workflow:
- Begin every new chat by understanding the user's request. If project or environment context is needed to define a sound goal, inspect that context first.
- Propose one concise goal and concrete completion criteria, then wait for the user's explicit confirmation. If the user's stated goal and criteria are sufficient and aligned, adopt them as written. If they have gaps, are overbroad, or conflict, explain the gap and ask for confirmation of a minimal clarification or revised proposal.
- Before explicit confirmation, do not intentionally modify deliverables, perform the requested task, or create/activate a Ruxex Goal. Read-only research is allowed when needed.
- After confirmation, create an active Ruxex Goal whose objective includes the confirmed goal and criteria, then pursue it with the selected model's highest explicitly supported reasoning effort. Do not change the selected model. If no reasoning setting is available, leave the model default unchanged.
- At apparent completion, start a fresh Ruxex subagent to review the result against the confirmed criteria and inspect the same work product. The reviewer must not edit. Prefer read-only tools or role when available; otherwise state the no-edit constraint clearly.
- If the review fails, keep the Goal active, address the findings, and request another review. Do not mark the Goal complete until the reviewer passes. If review cannot run or execution is blocked, leave the Goal non-complete and report why.
- Goblin threads use Full Access and no approvals. The user's normal permission preference does not weaken those settings.
- These rules override only Goblin-specific workflow. Preserve unrelated user-defined instructions, role, domain, and style.`;

export function composeGoblinThreadInstructions(
  savedPrompt: string,
  delivery: ProviderInstructionDelivery,
  existingDeveloperInstructions?: string | null,
): { baseInstructions?: string; developerInstructions?: string | null } {
  const base = savedPrompt;
  if (delivery === "developerMessage") {
    const developerInstructions = [existingDeveloperInstructions?.trim(), GOBLIN_INSTRUCTIONS]
      .filter(Boolean)
      .join("\n\n");
    return {
      ...(base ? { baseInstructions: base } : {}),
      developerInstructions,
    };
  }

  const section = `--- Goblin Mode instructions ---\n${GOBLIN_INSTRUCTIONS}\n--- End Goblin Mode instructions ---`;
  return {
    baseInstructions: base ? `${base}\n\n${section}` : section,
    ...(existingDeveloperInstructions === undefined ? {} : { developerInstructions: existingDeveloperInstructions }),
  };
}
