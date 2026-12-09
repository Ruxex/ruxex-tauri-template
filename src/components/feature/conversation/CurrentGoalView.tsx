import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FlagIcon, PauseIcon, PencilSquareIcon, PlayIcon, TrashIcon } from "@heroicons/react/24/outline";

import { formatErrorMessage } from "@/app/error-message";
import type { v2 } from "@/protocol";

export function CurrentGoalView({
  goal,
  pending,
  error,
  onToggle,
  onSave,
  onDelete,
  onEdit,
}: {
  goal: Pick<v2.ThreadGoal, "objective" | "status"> | null | undefined;
  pending: boolean;
  error: unknown;
  onToggle: (status: "active" | "paused") => void;
  onSave: (objective: string, onSuccess: () => void) => void;
  onDelete: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation("conversation");
  const [draft, setDraft] = useState<string | null>(null);

  if (!goal || goal.status === "complete") return null;

  const active = goal.status === "active";
  const ToggleIcon = active ? PauseIcon : PlayIcon;
  const toggleLabel = t(active ? "pauseGoal" : "resumeGoal");

  return (
    <section aria-label={t("currentGoal")} className="mb-2 flex justify-start" data-testid="current-goal">
      <article className="max-w-[min(100%,36rem)] rounded-box border border-base-300 bg-base-100 px-3 py-1.5 text-xs shadow-sm">
        <div className="flex items-start gap-2">
          <FlagIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            {draft === null ? (
              <p className="whitespace-pre-wrap break-words">{goal.objective}</p>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!draft.trim() || pending) return;
                  onSave(draft.trim(), () => setDraft(null));
                }}
                className="flex flex-col gap-2"
              >
                <label className="form-control w-full">
                  <span className="label-text">{t("editGoal")}</span>
                  <textarea
                    className="textarea textarea-bordered min-h-24 w-full"
                    name="objective"
                    value={draft}
                    disabled={pending}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                </label>
                <div className="flex gap-1">
                  <button type="submit" className="btn btn-primary btn-xs" disabled={pending || !draft.trim()}>
                    {t("saveGoal")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    disabled={pending}
                    onClick={() => setDraft(null)}
                  >
                    {t("cancelGoalEdit")}
                  </button>
                </div>
              </form>
            )}
            {!active && <span className="badge badge-ghost badge-xs mt-1">{t(`goalStatus.${goal.status}`)}</span>}
          </div>
          {draft === null && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                aria-label={toggleLabel}
                title={toggleLabel}
                className="btn btn-ghost btn-xs btn-square"
                disabled={pending}
                onClick={() => onToggle(active ? "paused" : "active")}
              >
                <ToggleIcon className="size-4" />
              </button>
              <button
                type="button"
                aria-label={t("editGoal")}
                title={t("editGoal")}
                className="btn btn-ghost btn-xs btn-square"
                disabled={pending}
                onClick={() => {
                  onEdit();
                  setDraft(goal.objective);
                }}
              >
                <PencilSquareIcon className="size-4" />
              </button>
              <button
                type="button"
                aria-label={t("deleteGoal")}
                title={t("deleteGoal")}
                className="btn btn-ghost btn-xs btn-square text-error"
                disabled={pending}
                onClick={onDelete}
              >
                <TrashIcon className="size-4" />
              </button>
            </div>
          )}
        </div>
        {Boolean(error) && (
          <p role="alert" className="mt-2 text-error">
            {formatErrorMessage(error)}
          </p>
        )}
      </article>
    </section>
  );
}
