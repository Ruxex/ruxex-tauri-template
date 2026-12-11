import { SignalIcon } from "@heroicons/react/20/solid";
import {
  ArrowPathIcon as StatusArrowPathIcon,
  CheckCircleIcon as StatusCheckCircleIcon,
  ExclamationTriangleIcon as SolidExclamationTriangleIcon,
} from "@heroicons/react/16/solid";

import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation, useNavigate } from "react-router-dom";

import { useAccount, useAppServerStatus } from "@/app-server/hooks";
import { isDesktopRuntime } from "@/app-server/runtime";
import { SIDEBAR_PANELS, type SidebarIcon, type SidebarPanel, type SidebarPanelDefinition } from "./navigation";
import { SidebarContextPanel } from "./RouteSidebar";

const TOOLTIP_GAP_PX = 8;
const TOOLTIP_VIEWPORT_PADDING_PX = 8;
const TOOLTIP_HOVER_CLOSE_DELAY_MS = 120;

type ProjectSidebarProps = {
  activePanel: SidebarPanel;
  collapsed: boolean;
  showContextPanel?: boolean;
  selectedThreadId?: string;
  onPanelChange: (panel: SidebarPanel) => void;
  onToggle: () => void;
};

export function ProjectSidebar({
  activePanel,
  collapsed,
  showContextPanel = true,
  selectedThreadId,
  onPanelChange,
  onToggle,
}: ProjectSidebarProps) {
  const { t } = useTranslation("navigation");
  const navigate = useNavigate();
  const location = useLocation();
  const account = useAccount();
  const accountIsSignedOut = account.data?.authStatus === "unauthenticated";
  const contextPanelVisible = showContextPanel && !collapsed;

  function selectPanel(panel: SidebarPanelDefinition) {
    onPanelChange(panel.id);
    if (panel.id === "home" && location.pathname.startsWith("/chat/") && location.pathname !== "/chat/new") {
      return;
    }
    void navigate(panel.route);
  }

  const primaryPanels = SIDEBAR_PANELS.filter((panel) => panel.id !== "account" && panel.id !== "settings");
  const secondaryPanels = SIDEBAR_PANELS.filter((panel) => panel.id === "account" || panel.id === "settings");

  return (
    <aside
      className={`workbench-sidebar relative flex h-full max-h-full min-h-0 shrink-0 overflow-hidden ${contextPanelVisible ? "w-full" : "workbench-sidebar-collapsed w-14"}`}
      aria-label={t("navigation:workspaceSidebar")}
    >
      <nav
        aria-label={t("navigation:workspaceNavigation")}
        className="flex h-full min-h-0 w-14 shrink-0 flex-col items-center border-r border-base-300 bg-base-100 py-3"
      >
        <div className="flex w-full flex-col items-center gap-1">
          {primaryPanels.map((panel) => (
            <RailButton
              active={activePanel === panel.id}
              key={panel.id}
              label={t(`navigation:${panel.id}`)}
              icon={panel.icon}
              onClick={() => selectPanel(panel)}
            />
          ))}
        </div>
        <div className="mt-auto flex w-full flex-col items-center gap-1" data-testid="secondary-navigation">
          {secondaryPanels.map((panel) => (
            <Fragment key={panel.id}>
              {panel.id === "account" && isDesktopRuntime && <AppServerStatusRailLink />}
              <RailButton
                active={activePanel === panel.id}
                label={t(`navigation:${panel.id}`)}
                warning={panel.id === "account" && accountIsSignedOut}
                warningLabel={t("navigation:notSignedIn")}
                icon={panel.icon}
                onClick={() => selectPanel(panel)}
              />
            </Fragment>
          ))}
        </div>
      </nav>
      {contextPanelVisible && (
        <SidebarContextPanel activePanel={activePanel} onClose={onToggle} selectedThreadId={selectedThreadId} />
      )}
    </aside>
  );
}

function AppServerStatusRailLink() {
  const { t } = useTranslation("navigation");
  const status = useAppServerStatus();
  const [hovered, setHovered] = useState(false);
  const [tooltipHovered, setTooltipHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [tooltipDismissed, setTooltipDismissed] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState<{ top: number; left: number } | null>(null);
  const linkRef = useRef<HTMLAnchorElement | null>(null);
  const tooltipRef = useRef<HTMLSpanElement | null>(null);
  const hoverCloseTimeoutRef = useRef<number | null>(null);
  const tooltipId = useId();

  const state =
    status.isSuccess && status.data !== null && status.data !== undefined
      ? "connected"
      : status.isFetching && status.data == null
        ? "checking"
        : "disconnected";
  const stateLabel = t(`navigation:appServerConnection.${state}`);
  const StateIcon =
    state === "connected"
      ? StatusCheckCircleIcon
      : state === "checking"
        ? StatusArrowPathIcon
        : SolidExclamationTriangleIcon;
  const stateColor = state === "connected" ? "text-success" : state === "checking" ? "text-warning" : "text-error";
  const tooltipVisible = (hovered || tooltipHovered || focused) && !tooltipDismissed;

  useLayoutEffect(() => {
    if (!tooltipVisible) {
      setTooltipPosition(null);
      return;
    }

    const updatePosition = () => {
      const link = linkRef.current;
      if (!link) return;

      const linkBounds = link.getBoundingClientRect();
      const tooltipBounds = tooltipRef.current?.getBoundingClientRect();
      const tooltipWidth = tooltipBounds?.width ?? 180;
      const tooltipHeight = tooltipBounds?.height ?? 32;
      const rightPosition = linkBounds.right + TOOLTIP_GAP_PX;
      const left =
        rightPosition + tooltipWidth <= window.innerWidth - TOOLTIP_VIEWPORT_PADDING_PX
          ? rightPosition
          : Math.max(TOOLTIP_VIEWPORT_PADDING_PX, linkBounds.left - tooltipWidth - TOOLTIP_GAP_PX);
      const centerY = linkBounds.top + linkBounds.height / 2;
      const top = Math.min(
        Math.max(centerY, tooltipHeight / 2 + TOOLTIP_VIEWPORT_PADDING_PX),
        window.innerHeight - tooltipHeight / 2 - TOOLTIP_VIEWPORT_PADDING_PX,
      );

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
      if (hoverCloseTimeoutRef.current !== null) {
        window.clearTimeout(hoverCloseTimeoutRef.current);
      }
    },
    [],
  );

  function keepTooltipOpen() {
    if (hoverCloseTimeoutRef.current !== null) {
      window.clearTimeout(hoverCloseTimeoutRef.current);
      hoverCloseTimeoutRef.current = null;
    }
  }

  function scheduleTooltipClose() {
    if (hoverCloseTimeoutRef.current !== null) {
      window.clearTimeout(hoverCloseTimeoutRef.current);
    }
    hoverCloseTimeoutRef.current = window.setTimeout(() => {
      setHovered(false);
      setTooltipHovered(false);
      hoverCloseTimeoutRef.current = null;
    }, TOOLTIP_HOVER_CLOSE_DELAY_MS);
  }

  return (
    <>
      <NavLink
        ref={linkRef}
        aria-describedby={tooltipId}
        aria-label={t("navigation:appServer")}
        className={({ isActive }) =>
          `btn btn-ghost btn-square group relative text-lg ${isActive ? "btn-active text-primary" : ""}`
        }
        onBlur={() => {
          setFocused(false);
          setTooltipDismissed(false);
        }}
        onFocus={() => {
          setFocused(true);
          setTooltipDismissed(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setTooltipDismissed(true);
          }
        }}
        onMouseEnter={() => {
          keepTooltipOpen();
          setHovered(true);
          setTooltipDismissed(false);
        }}
        onMouseLeave={scheduleTooltipClose}
        to="/settings/app-server"
      >
        <span className="relative inline-flex">
          <SignalIcon aria-hidden="true" className="size-5" />
          <span
            className={`absolute -bottom-1 -right-1 inline-flex size-3.5 items-center justify-center rounded-full bg-base-100 ${stateColor}`}
          >
            <StateIcon aria-hidden="true" className={`size-3 ${state === "checking" ? "animate-spin" : ""}`} />
          </span>
        </span>
      </NavLink>
      {typeof document !== "undefined" &&
        createPortal(
          <span
            ref={tooltipRef}
            className={`fixed z-[100] w-max max-w-[calc(100vw-1rem)] rounded-box border border-base-300 bg-base-200 px-2 py-1 text-xs font-normal text-base-content shadow-xl ${tooltipVisible && tooltipPosition ? "visible opacity-100" : "invisible opacity-0"}`}
            id={tooltipId}
            onMouseEnter={() => {
              keepTooltipOpen();
              setTooltipHovered(true);
            }}
            onMouseLeave={scheduleTooltipClose}
            role="tooltip"
            style={tooltipPosition ?? { top: 0, left: 0 }}
          >
            {t("navigation:appServerTooltip", { status: stateLabel })}
          </span>,
          document.body,
        )}
    </>
  );
}

function RailButton({
  active,
  icon,
  label,
  warning = false,
  warningLabel,
  onClick,
}: {
  active: boolean;
  icon: SidebarIcon;
  label: string;
  warning?: boolean;
  warningLabel?: string;
  onClick: () => void;
}) {
  const Icon = icon;
  const accessibleLabel = warning && warningLabel ? `${label}, ${warningLabel}` : label;
  const title = warning && warningLabel ? `${label} — ${warningLabel}` : label;

  return (
    <button
      aria-label={accessibleLabel}
      aria-pressed={active}
      className={`btn btn-ghost btn-square text-lg ${active ? "btn-active text-primary" : ""}`}
      title={title}
      type="button"
      onClick={onClick}
    >
      <span className="relative inline-flex">
        <Icon aria-hidden="true" className="size-5" />
        {warning && (
          <span className="absolute -bottom-1 -right-1 inline-flex size-3.5 items-center justify-center rounded-full bg-base-100 text-warning">
            <SolidExclamationTriangleIcon aria-hidden="true" className="size-3.5" />
          </span>
        )}
      </span>
    </button>
  );
}
