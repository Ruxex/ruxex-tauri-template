import { i18n } from "@/app/i18n";
import { useTranslation } from "react-i18next";
import { ExclamationTriangleIcon, LockClosedIcon, ShieldCheckIcon } from "@heroicons/react/24/outline";
import { useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import type { PermissionMode } from "./composer-model";
import { useCloseDropdownOnOutsidePointerDown } from "../common/useCloseDropdown";

type PermissionMenuProps = {
  disabled: boolean;
  locked?: boolean;
  mode: PermissionMode;
  onModeChange: (mode: PermissionMode) => void;
};

function closeDropdown(event: SyntheticEvent<HTMLElement>) {
  event.currentTarget.closest("details")?.removeAttribute("open");
}

function getPermissionOptions(): Array<{ description: string; label: string; mode: PermissionMode }> {
  return [
    {
      description: i18n.t("conversation:askBeforeActionsThatNeedApproval"),
      label: i18n.t("conversation:askForApproval"),
      mode: "ask",
    },
    {
      description: i18n.t("conversation:canInspectFilesButCannotChangeThemOrAccessTheNetwork"),
      label: i18n.t("conversation:readonly"),
      mode: "read-only",
    },
    {
      description: i18n.t("conversation:canChangeFilesAndUseToolsWithoutApproval"),
      label: i18n.t("conversation:fullAccess"),
      mode: "full-access",
    },
  ];
}

function permissionModeLabel(mode: PermissionMode): string {
  return getPermissionOptions().find((option) => option.mode === mode)?.label ?? i18n.t("conversation:askForApproval");
}

export function PermissionMenu({ disabled, locked = false, mode, onModeChange }: PermissionMenuProps) {
  const { t } = useTranslation("conversation");
  const detailsRef = useCloseDropdownOnOutsidePointerDown();
  const menuRef = useRef<HTMLUListElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const isFullAccess = mode === "full-access";
  const PermissionIcon = isFullAccess ? ExclamationTriangleIcon : ShieldCheckIcon;

  useLayoutEffect(() => {
    if (!isOpen) return;

    function updateMenuPosition() {
      const composer = detailsRef.current?.closest("form");
      const menu = menuRef.current;
      if (!composer || !menu) return;

      const composerBounds = composer.getBoundingClientRect();
      const menuHeight = menu.getBoundingClientRect().height;
      menu.style.left = `${composerBounds.left}px`;
      menu.style.top = `${Math.max(8, composerBounds.top - menuHeight - 8)}px`;
      menu.style.width = `${composerBounds.width}px`;
    }

    updateMenuPosition();
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [detailsRef, isOpen]);

  if (locked) {
    return (
      <button
        aria-label={t("fullAccessLocked")}
        className="btn btn-ghost btn-sm gap-1"
        disabled
        title={t("fullAccessLocked")}
        type="button"
      >
        <PermissionIcon aria-hidden="true" className={`size-4 ${isFullAccess ? "text-warning" : ""}`} />
        <span>{permissionModeLabel(mode)}</span>
        <LockClosedIcon aria-hidden="true" className="size-3.5" />
      </button>
    );
  }

  return (
    <details className="dropdown dropdown-top" onToggle={(event) => setIsOpen(event.currentTarget.open)} ref={detailsRef}>
      <summary aria-label={t("permissionMode")} className="btn btn-ghost btn-sm gap-1">
        <PermissionIcon aria-hidden="true" className={`size-4 ${isFullAccess ? "text-warning" : ""}`} />
        <span>{permissionModeLabel(mode)}</span>
      </summary>
      <ul
        className="menu dropdown-content fixed z-20 mb-2 w-auto rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
        ref={menuRef}
        style={{ bottom: "auto" }}
      >
        {getPermissionOptions().map((option) => (
          <li key={option.mode}>
            <button
              aria-current={mode === option.mode ? "true" : undefined}
              aria-description={option.description}
              aria-label={option.label}
              className={mode === option.mode ? "active bg-primary/20 font-semibold text-base-content" : undefined}
              disabled={disabled}
              onClick={(event) => {
                onModeChange(option.mode);
                closeDropdown(event);
              }}
              role="menuitem"
              type="button"
            >
              <span className="flex flex-col items-start">
                <span>{option.label}</span>
                <span className="text-xs font-normal text-base-content/60">{option.description}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
