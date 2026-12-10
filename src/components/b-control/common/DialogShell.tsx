import { useTranslation } from "react-i18next";
import { useId, type ComponentType, type ReactNode, type SVGProps } from "react";

import { DialogHeader } from "./DialogParts";
import { useNativeModalDialog } from "./useNativeModalDialog";

type DialogShellProps = {
  children: ReactNode;
  closeLabel?: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  onClose: () => void;
  open: boolean;
  title: ReactNode;
  titleId?: string;
  wide?: boolean;
  bare?: boolean;
};

export function DialogShell({
  children,
  closeLabel,
  icon,
  onClose,
  open,
  title,
  titleId,
  wide = false,
  bare = false,
}: DialogShellProps) {
  const { t } = useTranslation("common");
  const resolvedCloseLabel = closeLabel ?? t("common:closeDialog");
  const generatedTitleId = useId();
  const resolvedTitleId = titleId ?? generatedTitleId;
  const dialogRef = useNativeModalDialog(open);

  if (!open) {
    return null;
  }

  return (
    <dialog
      aria-labelledby={resolvedTitleId}
      className={bare ? "modal p-0" : "modal"}
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        className={`modal-box ${
          bare
            ? "max-h-[100dvh] w-fit max-w-[100dvw] overflow-visible rounded-none bg-transparent p-0 shadow-none"
            : wide
              ? "max-h-[96dvh] w-[98vw] max-w-none overflow-auto overscroll-contain px-3 py-3 sm:px-5 sm:py-5"
              : "w-full max-w-2xl overflow-visible px-5 py-7"
        }`}
      >
        {bare ? (
          <h2 className="sr-only" id={resolvedTitleId}>
            {title}
          </h2>
        ) : (
          <DialogHeader
            closeLabel={resolvedCloseLabel}
            icon={icon}
            onClose={onClose}
            title={title}
            titleId={resolvedTitleId}
          />
        )}
        {children}
      </div>
      <form className="modal-backdrop" method="dialog">
        <button aria-label={resolvedCloseLabel} type="button" onClick={onClose}>
          {t("common:close")}
        </button>
      </form>
    </dialog>
  );
}
