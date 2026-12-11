import { CircleStackIcon, CurrencyDollarIcon } from "@heroicons/react/16/solid";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { currentUiLocale } from "@/app/i18n";
import { formatNumber, formatCompactNumber } from "@/app/locale-format";
import type { v2 } from "@/protocol";

const TOKEN_TOOLTIP_SHOW_DELAY_MS = 400;
const TOKEN_TOOLTIP_CLOSE_DELAY_MS = 120;
const TOOLTIP_GAP_PX = 8;
const TOOLTIP_VIEWPORT_PADDING_PX = 8;

type TokenUsageSectionProps = {
  usage: v2.ThreadTokenUsage | null;
};

export function TokenUsageSection({ usage }: TokenUsageSectionProps) {
  const { t } = useTranslation("conversation");
  const locale = currentUiLocale();
  const formatTokens = (value: number) => formatNumber(value, locale);
  const formatCompactTokens = (value: number) => formatCompactNumber(value, locale);
  const formatAmount = (value: number) => formatNumber(value, locale, { maximumFractionDigits: 2 });
  const tokenTooltipId = useId();
  const tokenCountRef = useRef<HTMLButtonElement | null>(null);
  const tokenTooltipRef = useRef<HTMLSpanElement | null>(null);
  const openTimeoutRef = useRef<number | null>(null);
  const closeTimeoutRef = useRef<number | null>(null);
  const pointerOverRef = useRef(false);
  const focusedRef = useRef(false);
  const dismissedRef = useRef(false);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState<{ top: number; left: number } | null>(null);

  function clearOpenTimeout() {
    if (openTimeoutRef.current !== null) {
      window.clearTimeout(openTimeoutRef.current);
      openTimeoutRef.current = null;
    }
  }

  function clearCloseTimeout() {
    if (closeTimeoutRef.current !== null) {
      window.clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  }

  function showTooltipAfterDelay() {
    clearCloseTimeout();
    clearOpenTimeout();
    if (dismissedRef.current) return;
    openTimeoutRef.current = window.setTimeout(() => {
      setTooltipVisible(true);
      openTimeoutRef.current = null;
    }, TOKEN_TOOLTIP_SHOW_DELAY_MS);
  }

  function closeTooltipAfterDelay() {
    clearOpenTimeout();
    clearCloseTimeout();
    closeTimeoutRef.current = window.setTimeout(() => {
      closeTimeoutRef.current = null;
      if (!focusedRef.current && !pointerOverRef.current) {
        setTooltipVisible(false);
      }
    }, TOKEN_TOOLTIP_CLOSE_DELAY_MS);
  }

  function handlePointerEnter() {
    pointerOverRef.current = true;
    dismissedRef.current = false;
    showTooltipAfterDelay();
  }

  function handlePointerLeave() {
    pointerOverRef.current = false;
    closeTooltipAfterDelay();
  }

  function handleFocus() {
    focusedRef.current = true;
    dismissedRef.current = false;
    showTooltipAfterDelay();
  }

  function handleBlur() {
    focusedRef.current = false;
    closeTooltipAfterDelay();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      dismissTooltip();
    }
  }

  function handleClick() {
    if (tooltipVisible) {
      dismissTooltip();
      return;
    }
    clearOpenTimeout();
    clearCloseTimeout();
    dismissedRef.current = false;
    setTooltipVisible(true);
  }

  function dismissTooltip() {
    clearOpenTimeout();
    clearCloseTimeout();
    dismissedRef.current = true;
    setTooltipVisible(false);
  }

  useEffect(() => {
    if (!tooltipVisible) return;

    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        if (openTimeoutRef.current !== null) {
          window.clearTimeout(openTimeoutRef.current);
          openTimeoutRef.current = null;
        }
        if (closeTimeoutRef.current !== null) {
          window.clearTimeout(closeTimeoutRef.current);
          closeTimeoutRef.current = null;
        }
        dismissedRef.current = true;
        setTooltipVisible(false);
      }
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [tooltipVisible]);

  useLayoutEffect(() => {
    if (!tooltipVisible) {
      setTooltipPosition(null);
      return;
    }

    const updatePosition = () => {
      const triggerBounds = tokenCountRef.current?.getBoundingClientRect();
      if (!triggerBounds) return;

      const tooltipBounds = tokenTooltipRef.current?.getBoundingClientRect();
      const tooltipWidth = tooltipBounds?.width ?? 160;
      const tooltipHeight = tooltipBounds?.height ?? 28;
      const left = Math.min(
        Math.max(triggerBounds.left + triggerBounds.width / 2 - tooltipWidth / 2, TOOLTIP_VIEWPORT_PADDING_PX),
        window.innerWidth - tooltipWidth - TOOLTIP_VIEWPORT_PADDING_PX,
      );
      const top =
        triggerBounds.top >= tooltipHeight + TOOLTIP_GAP_PX + TOOLTIP_VIEWPORT_PADDING_PX
          ? triggerBounds.top - tooltipHeight - TOOLTIP_GAP_PX
          : triggerBounds.bottom + TOOLTIP_GAP_PX;

      setTooltipPosition({ top, left });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [tooltipVisible]);

  useLayoutEffect(
    () => () => {
      if (openTimeoutRef.current !== null) {
        window.clearTimeout(openTimeoutRef.current);
      }
      if (closeTimeoutRef.current !== null) {
        window.clearTimeout(closeTimeoutRef.current);
      }
    },
    [],
  );

  if (!usage) {
    return null;
  }

  const tokenSummary = t("tokenSummary", {
    input: formatTokens(usage.total.inputTokens),
    output: formatTokens(usage.total.outputTokens),
  });

  return (
    <section aria-labelledby="thread-summary-token-usage">
      <h3 className="sr-only" id="thread-summary-token-usage">
        {t("tokenUsage")}
      </h3>
      <dl className="flex min-w-0 items-center gap-2 rounded px-1 py-1 text-xs">
        <dt className="flex shrink-0 items-center gap-1.5 font-medium text-base-content/80">
          <CircleStackIcon aria-hidden="true" className="size-4" />
          <span>{t("tokens")}</span>
        </dt>
        <dd className="ml-auto flex min-w-0 items-center gap-1.5 font-medium tabular-nums">
          <button
            ref={tokenCountRef}
            aria-describedby={tokenTooltipId}
            aria-controls={tokenTooltipId}
            aria-expanded={tooltipVisible}
            className="rounded-sm border-0 bg-transparent p-0 text-inherit focus-visible:outline-2 focus-visible:outline-primary"
            title={t("totalTokensTitle", { count: formatTokens(usage.total.totalTokens) })}
            onBlur={handleBlur}
            onClick={handleClick}
            onFocus={handleFocus}
            onKeyDown={handleKeyDown}
            onPointerEnter={handlePointerEnter}
            onPointerLeave={handlePointerLeave}
            type="button"
          >
            <span aria-hidden="true">{formatCompactTokens(usage.total.totalTokens)}</span>
          </button>
        </dd>
      </dl>
      {typeof document !== "undefined" &&
        createPortal(
          <span
            ref={tokenTooltipRef}
            className={`fixed z-[100] w-max max-w-[calc(100vw-1rem)] rounded-box border border-base-300 bg-base-200 px-2 py-1 text-xs font-normal text-base-content shadow-xl ${tooltipVisible && tooltipPosition ? "visible opacity-100" : "invisible opacity-0"}`}
            id={tokenTooltipId}
            onPointerEnter={handlePointerEnter}
            onPointerLeave={handlePointerLeave}
            role="tooltip"
            style={tooltipPosition ?? { top: 0, left: 0 }}
          >
            {tokenSummary}
          </span>,
          document.body,
        )}
      {usage.totalAmount !== null && (
        <dl className="flex min-w-0 items-center gap-2 rounded px-1 py-1 text-xs">
          <dt className="flex shrink-0 items-center gap-1.5 font-medium text-base-content/80">
            <CurrencyDollarIcon aria-hidden="true" className="size-4" />
            <span>{t("amount")}</span>
          </dt>
          <dd
            className="ml-auto min-w-0 truncate font-medium tabular-nums"
            title={t("totalAmount", {
              amount: formatAmount(usage.totalAmount),
            })}
          >
            <span aria-hidden="true">{formatAmount(usage.totalAmount)}</span>
            <span className="sr-only">
              {t("totalAmountAccessible", {
                amount: formatAmount(usage.totalAmount),
              })}
            </span>
          </dd>
        </dl>
      )}
    </section>
  );
}
