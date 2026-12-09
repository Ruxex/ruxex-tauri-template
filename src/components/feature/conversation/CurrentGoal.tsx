import { useClearThreadGoal, useSetThreadGoal, useThreadGoal } from "@/app-server/hooks";
import { CurrentGoalView } from "./CurrentGoalView";

export function CurrentGoal({ threadId }: { threadId: string }) {
  return <GoalCard key={threadId} threadId={threadId} />;
}

function GoalCard({ threadId }: { threadId: string }) {
  const goal = useThreadGoal(threadId).data?.goal;
  const setGoal = useSetThreadGoal();
  const clearGoal = useClearThreadGoal();
  return (
    <CurrentGoalView
      goal={goal}
      pending={setGoal.isPending || clearGoal.isPending}
      error={setGoal.error || clearGoal.error}
      onToggle={(status) => setGoal.mutate({ threadId, status })}
      onSave={(objective, onSuccess) => setGoal.mutate({ threadId, objective }, { onSuccess })}
      onDelete={() => clearGoal.mutate({ threadId })}
      onEdit={() => {
        setGoal.reset();
        clearGoal.reset();
      }}
    />
  );
}
