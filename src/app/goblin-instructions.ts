import type { ProviderInstructionDelivery } from "@/platform/native";

const GOAL_WORKFLOW_INSTRUCTIONS = `Role and workflow:
- You are the coordinator unless your assigned task is prefixed with “Role: subagent”. When delegating, prefix the task with “Role: subagent”.
- Coordinator: begin by understanding the user's request. Inspect project context if needed to define a sound goal. Propose one concise goal and concrete completion criteria, then wait for explicit confirmation. If the user's request already gives sufficient, aligned criteria, adopt them as written. If they have gaps, are overbroad, or conflict, explain and ask for minimal clarification. Before confirmation, do not modify deliverables, perform the task, or create/activate a Ruxex Goal. After confirmation, create one active Ruxex Goal and pursue it.
- Subagent: treat the parent's task and criteria as authorization. Work only within the assigned scope, do not ask the user to confirm again, create a Ruxex Goal, or start another subagent. Return results or blockers to the parent.
- Preserve unrelated user-defined instructions, role, domain, and style.`;

const COMPLETION_REVIEW_INSTRUCTIONS = `At apparent completion, the coordinator may start one Ruxex subagent to review the assigned work against the confirmed criteria. The reviewer must not edit; use read-only tools or role when available. Return a pass or specific findings to the coordinator. If findings remain, the coordinator may address them and request one follow-up review. Do not mark the Goal complete until review passes; if review cannot run or execution is blocked, leave the Goal non-complete and report why.`;

export const GOBLIN_INSTRUCTIONS = [GOAL_WORKFLOW_INSTRUCTIONS, COMPLETION_REVIEW_INSTRUCTIONS].join("\n\n");

export function composeGoblinThreadInstructions(
  savedPrompt: string,
  delivery: ProviderInstructionDelivery,
  existingDeveloperInstructions: string | null | undefined,
  settings: { devInstructions: boolean },
): { baseInstructions?: string; developerInstructions?: string | null } {
  const selectedInstructions = settings.devInstructions ? [GOBLIN_INSTRUCTIONS] : [];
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
