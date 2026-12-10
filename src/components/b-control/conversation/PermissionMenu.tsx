import { LockClosedIcon } from "@heroicons/react/16/solid";
import { ExclamationTriangleIcon, ShieldCheckIcon } from "@heroicons/react/16/solid";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { i18n } from "@/app/i18n";
import type { PermissionMode } from "./composer-model";

type PermissionMenuProps = {
  disabled: boolean;
  locked?: boolean;
  mode: PermissionMode;
  placement?: "composer" | "dialog";
  onModeChange: (mode: PermissionMode) => void;
};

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

export function PermissionMenu({
  disabled,
  locked = false,
  mode,
  placement = "composer",
  onModeChange,
}: PermissionMenuProps) {
  const { t } = useTranslation("conversation");
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const isFullAccess = mode === "full-access";
  const PermissionIcon = isFullAccess ? ExclamationTriangleIcon : ShieldCheckIcon;

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (detailsRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      detailsRef.current?.removeAttribute("open");
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;

    function updateMenuPosition() {
      const trigger = detailsRef.current;
      const menu = menuRef.current;
      if (!trigger || !menu) return;

      const menuHeight = menu.getBoundingClientRect().height;
      if (placement === "dialog") {
        const triggerBounds = trigger.getBoundingClientRect();
        const width = Math.min(320, window.innerWidth - 16);
        const left = Math.max(8, Math.min(triggerBounds.left, window.innerWidth - width - 8));
        const roomBelow = window.innerHeight - triggerBounds.bottom - 8;
        const roomAbove = triggerBounds.top - 8;
        const placeAbove = roomBelow < menuHeight && roomAbove > roomBelow;
        const availableHeight = Math.max(0, placeAbove ? roomAbove : roomBelow);
        const top = placeAbove
          ? Math.max(8, triggerBounds.top - Math.min(menuHeight, availableHeight) - 8)
          : Math.min(
              triggerBounds.bottom + 8,
              Math.max(8, window.innerHeight - Math.min(menuHeight, availableHeight) - 8),
            );

        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        menu.style.width = `${width}px`;
        menu.style.maxHeight = `${availableHeight}px`;
        return;
      }

      const composer = trigger.closest("form");
      if (!composer) return;
      const composerBounds = composer.getBoundingClientRect();
      menu.style.left = `${composerBounds.left}px`;
      menu.style.top = `${Math.max(8, composerBounds.top - menuHeight - 8)}px`;
      menu.style.width = `${composerBounds.width}px`;
      menu.style.maxHeight = "";
    }

    updateMenuPosition();
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [isOpen, placement]);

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

  const menu = (
    <ul
      className="menu dropdown-content fixed z-20 mb-2 max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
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
            onClick={() => {
              onModeChange(option.mode);
              detailsRef.current?.removeAttribute("open");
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
  );

  return (
    <>
      <details
        className="dropdown dropdown-top"
        onToggle={(event) => setIsOpen(event.currentTarget.open)}
        ref={detailsRef}
      >
        <summary
          aria-label={t("permissionMode")}
          className={
            placement === "dialog"
              ? "btn min-h-11 w-full justify-start gap-2 border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200"
              : "btn btn-ghost btn-sm gap-1"
          }
        >
          <PermissionIcon aria-hidden="true" className={`size-4 ${isFullAccess ? "text-warning" : ""}`} />
          <span>{permissionModeLabel(mode)}</span>
        </summary>
        {placement === "composer" && menu}
      </details>
      {placement === "dialog" && isOpen && detailsRef.current?.closest("dialog")
        ? createPortal(menu, detailsRef.current.closest("dialog") as HTMLDialogElement)
        : null}
    </>
  );
}
