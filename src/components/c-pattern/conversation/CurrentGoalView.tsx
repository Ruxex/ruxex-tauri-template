import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FlagIcon, PauseIcon, PencilSquareIcon, PlayIcon, TrashIcon } from "@heroicons/react/24/outline";
import { ExclamationTriangleIcon } from "@heroicons/react/20/solid";

import { formatErrorMessage } from "@/app/error-message";
import { DialogShell } from "@/components/b-control/common/DialogShell";
import type { v2 } from "@/protocol";

const MAX_GOAL_PREVIEW_LENGTH = 120;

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
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);

  if (!goal || goal.status === "complete") return null;

  const active = goal.status === "active";
  const paused = goal.status === "paused";
  const goalCharacters = Array.from(goal.objective);
  const objectiveIsTruncated = goalCharacters.length > MAX_GOAL_PREVIEW_LENGTH;
  const objectivePreview = objectiveIsTruncated
    ? `${goalCharacters.slice(0, MAX_GOAL_PREVIEW_LENGTH).join("")}…`
    : goal.objective;
  const ToggleIcon = active ? PauseIcon : PlayIcon;
  const toggleLabel = t(active ? "pauseGoal" : "resumeGoal");

  return (
    <section aria-label={t("currentGoal")} className="mb-2 flex justify-start" data-testid="current-goal">
      <article className="max-w-[min(100%,36rem)] rounded-box border border-base-300 bg-base-100 px-3 py-1.5 text-xs shadow-sm">
        <div className="flex items-center gap-2">
          {draft !== null ? null : paused ? (
            <span aria-label={t("goalStatus.paused")} className="relative size-4 shrink-0" role="img">
              <FlagIcon aria-hidden="true" className="size-4" />
              <ExclamationTriangleIcon
                aria-hidden="true"
                className="absolute -right-1 -bottom-0.5 size-3 text-warning"
              />
            </span>
          ) : (
            <FlagIcon aria-hidden="true" className="size-4" />
          )}
          <div className="group relative min-w-0 flex-1">
            {draft === null ? (
              <>
                <p
                  className="whitespace-pre-wrap break-words focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  tabIndex={objectiveIsTruncated ? 0 : undefined}
                >
                  <span aria-hidden={objectiveIsTruncated ? true : undefined}>{objectivePreview}</span>
                  {objectiveIsTruncated && <span className="sr-only">{goal.objective}</span>}
                </p>
                {objectiveIsTruncated && (
                  <span
                    aria-hidden="true"
                    className="invisible absolute bottom-full left-0 z-30 mb-2 max-w-[min(80vw,36rem)] whitespace-pre-wrap break-words rounded-box border border-base-300 bg-base-100 px-2 py-1 text-xs leading-relaxed text-base-content opacity-0 shadow-lg group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
                    role="tooltip"
                  >
                    {goal.objective}
                  </span>
                )}
              </>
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
                  <span className="sr-only">{t("editGoal")}</span>
                  <textarea
                    className="textarea textarea-bordered min-h-24 w-full"
                    name="objective"
                    value={draft}
                    disabled={pending}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                </label>
                <div className="flex justify-end gap-1">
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
            {!active && !paused && (
              <span className="badge badge-ghost badge-xs mt-1">{t(`goalStatus.${goal.status}`)}</span>
            )}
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
                onClick={() => setDeleteConfirmationOpen(true)}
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
      <DialogShell
        open={deleteConfirmationOpen}
        onClose={() => setDeleteConfirmationOpen(false)}
        title={t("deleteGoal")}
      >
        <div className="modal-action">
          <button
            className="btn btn-ghost"
            disabled={pending}
            onClick={() => setDeleteConfirmationOpen(false)}
            type="button"
          >
            {t("cancel")}
          </button>
          <button
            className="btn btn-error"
            disabled={pending}
            onClick={() => {
              setDeleteConfirmationOpen(false);
              onDelete();
            }}
            type="button"
          >
            {t("deleteGoal")}
          </button>
        </div>
      </DialogShell>
    </section>
  );
}
