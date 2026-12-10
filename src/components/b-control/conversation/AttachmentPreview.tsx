import { XMarkIcon } from "@heroicons/react/16/solid";
import { useTranslation } from "react-i18next";
import { DocumentIcon } from "@heroicons/react/24/outline";
import type { ChatAttachment } from "./useChatAttachments";

export function AttachmentPreview({
  attachment,
  disabled,
  onRemove,
}: {
  attachment: ChatAttachment;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation("common");
  const accessibleName = t("selectedAttachment", { name: attachment.name });

  return (
    <fieldset
      aria-label={accessibleName}
      className="flex min-w-0 items-center gap-2 rounded-box border border-base-300 bg-base-200 p-2 text-sm"
      data-testid="selected-attachment"
    >
      <legend className="sr-only">{accessibleName}</legend>
      {attachment.isImage && attachment.previewUrl ? (
        <img alt={accessibleName} className="size-10 rounded object-cover" src={attachment.previewUrl} />
      ) : attachment.isImage ? (
        <span aria-hidden="true" className="size-10 animate-pulse rounded bg-base-300" />
      ) : (
        <DocumentIcon aria-hidden="true" className="size-10 shrink-0 rounded bg-base-300 p-2" />
      )}
      <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
      <button
        aria-label={t("removeAttachment", { name: attachment.name })}
        className="btn btn-ghost btn-xs btn-circle text-error"
        disabled={disabled}
        onClick={onRemove}
        title={t("removeAttachment", { name: attachment.name })}
        type="button"
      >
        <XMarkIcon aria-hidden="true" className="size-4" />
      </button>
    </fieldset>
  );
}
