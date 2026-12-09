import { useTranslation } from "react-i18next";
import type { SyntheticEvent } from "react";
import { availableSubmissionModes, type SubmissionMode } from "./composer-model";
import { useCloseDropdownOnOutsidePointerDown } from "../common/useCloseDropdown";

type SubmissionModeMenuProps = {
  activeTurnId: string | null;
  disabled: boolean;
  mode: SubmissionMode;
  onModeChange: (mode: SubmissionMode) => void;
};

function closeDropdown(event: SyntheticEvent<HTMLElement>) {
  event.currentTarget.closest("details")?.removeAttribute("open");
}

export function SubmissionModeMenu({ activeTurnId, disabled, mode, onModeChange }: SubmissionModeMenuProps) {
  const { t } = useTranslation("conversation");
  const modes = availableSubmissionModes(activeTurnId);
  const options: SubmissionMode[] = activeTurnId ? ["steer", "queue"] : ["send"];
  const detailsRef = useCloseDropdownOnOutsidePointerDown();

  return (
    <details className="dropdown dropdown-top dropdown-end" ref={detailsRef}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: summary is the native details trigger. */}
      <summary
        aria-disabled={disabled || undefined}
        aria-label={t("submissionModeMenu")}
        className={`btn btn-primary btn-sm join-item px-2 ${disabled ? "opacity-50" : ""}`}
        onClick={(event) => {
          if (disabled) event.preventDefault();
        }}
      >
        <span aria-hidden="true">▾</span>
      </summary>
      <ul className="menu dropdown-content z-20 mb-2 w-52 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg">
        {options.map((option) => (
          <li key={option}>
            <button
              aria-label={
                option === "send" ? t("send") : option === "steer" ? t("steerActiveTurn") : t("queueNextMessage")
              }
              aria-current={mode === option ? "true" : undefined}
              disabled={disabled || !modes.includes(option)}
              onClick={(event) => {
                onModeChange(option);
                closeDropdown(event);
              }}
              role="menuitem"
              type="button"
            >
              <span className="flex flex-col items-start">
                <span>
                  {option === "send" ? t("send") : option === "steer" ? t("steerActiveTurn") : t("queueNextMessage")}
                </span>
                <span className="text-xs font-normal text-base-content/60">
                  {option === "send"
                    ? t("startANewTurnWithThisMessage")
                    : option === "steer"
                      ? t("addThisMessageToTheCurrentResponse")
                      : t("sendItAfterTheCurrentTurnFinishes")}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
