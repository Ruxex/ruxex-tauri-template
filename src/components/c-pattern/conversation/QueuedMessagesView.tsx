import { useTranslation } from "react-i18next";
import { useState } from "react";
import { PencilSquareIcon, PhotoIcon, QueueListIcon, TrashIcon } from "@heroicons/react/24/outline";

import { formatErrorMessage } from "@/app/error-message";
import { DialogShell } from "@/components/b-control/common/DialogShell";
import type { v2 } from "@/protocol";
import { buildUserTextInput } from "./conversation-model";

const MAX_QUEUED_MESSAGE_PREVIEW_LENGTH = 80;

export function QueuedMessagesView({
  submissions,
  pending = false,
  error = null,
  onUpdate,
  onDelete,
}: {
  submissions: v2.QueuedSubmission[];
  pending?: boolean;
  error?: unknown;
  onUpdate?: (submission: v2.QueuedSubmission, input: v2.UserInput[]) => Promise<unknown>;
  onDelete?: (submission: v2.QueuedSubmission) => Promise<unknown>;
}) {
  const { t } = useTranslation("conversation");

  if (submissions.length === 0) {
    return null;
  }

  return (
    <section aria-label={t("queuedMessages")} className="flex justify-end" data-testid="queued-messages">
      <div className="flex max-w-full flex-col items-end gap-2">
        {submissions.map((submission) => (
          <QueuedMessage
            key={submission.id}
            onDelete={onDelete}
            onUpdate={onUpdate}
            pending={pending}
            submission={submission}
          />
        ))}
        {Boolean(error) && (
          <p role="alert" className="text-error">
            {formatErrorMessage(error)}
          </p>
        )}
      </div>
    </section>
  );
}

function QueuedMessage({
  submission,
  pending,
  onUpdate,
  onDelete,
}: {
  submission: v2.QueuedSubmission;
  pending: boolean;
  onUpdate?: (submission: v2.QueuedSubmission, input: v2.UserInput[]) => Promise<unknown>;
  onDelete?: (submission: v2.QueuedSubmission) => Promise<unknown>;
}) {
  const { t } = useTranslation("conversation");
  const { t: tCommon } = useTranslation("common");
  const [draft, setDraft] = useState<string | null>(null);
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false);

  const text = submission.input
    .map((input) => (input.type === "text" ? input.text : null))
    .filter((value): value is string => value !== null)
    .join("\n");
  const hasNonTextInput = submission.input.some((input) => input.type !== "text");
  const textCharacters = Array.from(text);
  const textIsTruncated = textCharacters.length > MAX_QUEUED_MESSAGE_PREVIEW_LENGTH;
  const textPreview = textIsTruncated
    ? `${textCharacters.slice(0, MAX_QUEUED_MESSAGE_PREVIEW_LENGTH).join("")}…`
    : text;

  return (
    <article className="max-w-[min(100%,36rem)] rounded-box border border-base-300 bg-base-100 px-3 py-2 text-sm shadow-sm">
      <div className="flex items-start gap-2">
        {hasNonTextInput ? (
          <PhotoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        ) : (
          <QueueListIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        )}
        <div className="group relative min-w-0 flex-1">
          {draft === null ? (
            <>
              <p
                className="whitespace-pre-wrap break-words focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                tabIndex={textIsTruncated ? 0 : undefined}
              >
                <span aria-hidden={textIsTruncated ? true : undefined}>
                  {textPreview || (hasNonTextInput ? t("imageAttachment") : t("queuedMessage"))}
                </span>
                {textIsTruncated && <span className="sr-only">{text}</span>}
              </p>
              {textIsTruncated && (
                <span
                  aria-hidden="true"
                  className="invisible absolute bottom-full left-0 z-30 mb-2 max-w-[min(80vw,36rem)] whitespace-pre-wrap break-words rounded-box border border-base-300 bg-base-100 px-2 py-1 text-xs leading-relaxed text-base-content opacity-0 shadow-lg group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
                  role="tooltip"
                >
                  {text}
                </span>
              )}
            </>
          ) : (
            <form
              className="flex min-w-0 flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const updatedText = draft.trim();
                if (!updatedText || pending || !onUpdate) return;
                const input: v2.UserInput[] = [];
                let insertedText = false;
                for (const entry of submission.input) {
                  if (entry.type === "text") {
                    if (!insertedText) {
                      input.push(buildUserTextInput(updatedText));
                      insertedText = true;
                    }
                  } else {
                    input.push(entry);
                  }
                }
                if (!insertedText) input.push(buildUserTextInput(updatedText));
                void onUpdate(submission, input)
                  .then(() => setDraft(null))
                  .catch(() => undefined);
              }}
            >
              <label className="form-control w-full">
                <span className="sr-only">{t("editMessage")}</span>
                <textarea
                  className="textarea textarea-bordered min-h-20 w-full text-sm"
                  name="queued-message"
                  value={draft}
                  disabled={pending}
                  onChange={(event) => setDraft(event.target.value)}
                />
              </label>
              <div className="flex justify-end gap-1">
                <button type="submit" className="btn btn-primary btn-xs" disabled={pending || !draft.trim()}>
                  {tCommon("save")}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={pending}
                  onClick={() => setDraft(null)}
                >
                  {t("cancel")}
                </button>
              </div>
            </form>
          )}
        </div>
        {draft === null && (onUpdate || onDelete) && (
          <div className="flex shrink-0 items-center gap-0.5">
            {onUpdate && (
              <button
                type="button"
                aria-label={t("editMessage")}
                title={t("editMessage")}
                className="btn btn-ghost btn-xs btn-square"
                disabled={pending}
                onClick={() => setDraft(text)}
              >
                <PencilSquareIcon aria-hidden="true" className="size-4" />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                aria-label={tCommon("delete")}
                title={tCommon("delete")}
                className="btn btn-ghost btn-xs btn-square text-error"
                disabled={pending}
                onClick={() => setDeleteConfirmationOpen(true)}
              >
                <TrashIcon aria-hidden="true" className="size-4" />
              </button>
            )}
          </div>
        )}
      </div>
      <DialogShell
        open={deleteConfirmationOpen}
        onClose={() => setDeleteConfirmationOpen(false)}
        title={tCommon("delete")}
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
              if (onDelete) void onDelete(submission).catch(() => undefined);
            }}
            type="button"
          >
            {tCommon("delete")}
          </button>
        </div>
      </DialogShell>
    </article>
  );
}
