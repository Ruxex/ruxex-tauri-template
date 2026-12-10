import { PlusIcon } from "@heroicons/react/20/solid";
import { ClipboardDocumentListIcon, FlagIcon, PaperClipIcon } from "@heroicons/react/16/solid";

import type { SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { useCloseDropdownOnOutsidePointerDown } from "../common/useCloseDropdown";

export type { PermissionMode } from "./composer-model";

type ComposerOptionsProps = {
  disabled: boolean;
  goalMode: boolean;
  onAttach: () => void;
  onGoalModeChange: () => void;
  onPlanModeChange: () => void;
  planModeDisabled?: boolean;
  planMode: boolean;
};

function closeDropdown(event: SyntheticEvent<HTMLElement>) {
  event.currentTarget.closest("details")?.removeAttribute("open");
}

export function ComposerOptions({
  disabled,
  goalMode,
  onAttach,
  onGoalModeChange,
  onPlanModeChange,
  planModeDisabled = false,
  planMode,
}: ComposerOptionsProps) {
  const { t } = useTranslation("conversation");
  const detailsRef = useCloseDropdownOnOutsidePointerDown();

  return (
    <details className="dropdown dropdown-top" ref={detailsRef}>
      <summary aria-label={t("composerOptions")} className="btn btn-ghost btn-sm btn-circle">
        <PlusIcon aria-hidden="true" className="size-5" />
      </summary>
      <ul className="menu dropdown-content z-20 mb-2 w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg">
        <li>
          <button
            aria-label={t("attachFile")}
            disabled={disabled}
            onClick={(event) => {
              onAttach();
              closeDropdown(event);
            }}
            role="menuitem"
            type="button"
          >
            <PaperClipIcon aria-hidden="true" className="size-4" />
            {t("attachFile")}
          </button>
        </li>
        <li>
          <button
            aria-current={goalMode ? "true" : undefined}
            aria-label={t("goalMode")}
            className={goalMode ? "active" : undefined}
            disabled={disabled}
            onClick={(event) => {
              onGoalModeChange();
              closeDropdown(event);
            }}
            role="menuitem"
            type="button"
          >
            <FlagIcon aria-hidden="true" className="size-4" />
            {t("goalMode")}
          </button>
        </li>
        <li>
          <button
            aria-current={planMode ? "true" : undefined}
            aria-label={t("planMode")}
            className={planMode ? "active" : undefined}
            disabled={disabled || planModeDisabled}
            onClick={(event) => {
              onPlanModeChange();
              closeDropdown(event);
            }}
            role="menuitem"
            type="button"
          >
            <ClipboardDocumentListIcon aria-hidden="true" className="size-4" />
            {t("planMode")}
          </button>
        </li>
      </ul>
    </details>
  );
}
