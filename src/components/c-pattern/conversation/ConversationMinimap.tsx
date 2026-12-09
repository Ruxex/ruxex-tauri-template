import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import type { ConversationViewItem } from "./conversation-model";

const MAX_MARKER_GAP_PX = 28;
const MIN_MARKER_GAP_PX = 14;
const MAX_MARKER_SPAN_PX = 360;
const MARKER_RAIL_PADDING_PX = 96;
const MAX_HOVER_OFFSET_PX = 15;
const HOVER_OFFSET_RADIUS = 3;
const HOVER_TOOLTIP_GAP_PX = 12;

type ConversationMinimapProps = {
  items: ConversationViewItem[];
  timelineRef: React.RefObject<HTMLElement | null>;
};

export function ConversationMinimap({ items, timelineRef }: ConversationMinimapProps) {
  const { t } = useTranslation("conversation");

  const userItems = useMemo(() => items.filter((item) => item.type === "userMessage"), [items]);
  const [activeId, setActiveId] = useState<string | null>(userItems.at(-1)?.id ?? null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoverPosition, setHoverPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const markerButtonsRef = useRef(new Map<string, HTMLButtonElement>());
  const hoverCloseTimeoutRef = useRef<number | null>(null);
  const previousLastUserIdRef = useRef<string | null>(userItems.at(-1)?.id ?? null);

  useEffect(() => {
    const lastUserId = userItems.at(-1)?.id ?? null;
    if (lastUserId !== previousLastUserIdRef.current) {
      setActiveId(lastUserId);
    }
    previousLastUserIdRef.current = lastUserId;
  }, [userItems]);

  useEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline || userItems.length === 0) {
      return;
    }

    const scrollContainer = timeline.closest<HTMLElement>("[data-conversation-scroll]") ?? timeline;

    const findItemElement = (id: string) =>
      Array.from(timeline.querySelectorAll<HTMLElement>("[data-conversation-item-id]")).find(
        (element) => element.dataset.conversationItemId === id,
      );

    const updateActive = () => {
      const viewportCenter = scrollContainer.getBoundingClientRect().top + scrollContainer.clientHeight / 2;
      const closest = userItems
        .map((item) => ({
          id: item.id,
          element: findItemElement(item.id),
        }))
        .filter((entry): entry is { id: string; element: HTMLElement } => entry.element !== undefined)
        .sort(
          (left, right) =>
            Math.abs(left.element.getBoundingClientRect().top - viewportCenter) -
            Math.abs(right.element.getBoundingClientRect().top - viewportCenter),
        )[0];

      if (closest) {
        setActiveId(closest.id);
      }
    };

    updateActive();
    scrollContainer.addEventListener("scroll", updateActive, {
      passive: true,
    });

    return () => {
      scrollContainer.removeEventListener("scroll", updateActive);
    };
  }, [timelineRef, userItems]);

  useEffect(() => {
    if (!hoveredId) {
      setHoverPosition(null);
      return;
    }

    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHoveredId(null);
      }
    };

    const updatePosition = () => {
      const button = markerButtonsRef.current.get(hoveredId);
      if (!button) return;

      const bounds = button.getBoundingClientRect();
      setHoverPosition({
        top: bounds.top + bounds.height / 2,
        left: bounds.right + HOVER_TOOLTIP_GAP_PX,
      });
    };

    updatePosition();
    window.addEventListener("keydown", dismissOnEscape);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("keydown", dismissOnEscape);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [hoveredId]);

  useEffect(
    () => () => {
      if (hoverCloseTimeoutRef.current !== null) {
        window.clearTimeout(hoverCloseTimeoutRef.current);
      }
    },
    [],
  );

  if (typeof document === "undefined") {
    return null;
  }

  const hasMarkers = userItems.length > 0;
  const hoveredIndex = hoveredId ? userItems.findIndex((item) => item.id === hoveredId) : -1;

  function jumpTo(item: ConversationViewItem) {
    const timeline = timelineRef.current;
    const target = timeline
      ? Array.from(timeline.querySelectorAll<HTMLElement>("[data-conversation-item-id]")).find(
          (element) => element.dataset.conversationItemId === item.id,
        )
      : null;

    target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setActiveId(item.id);
    setHoveredId(null);
  }

  function keepPreviewOpen(id: string) {
    if (hoverCloseTimeoutRef.current !== null) {
      window.clearTimeout(hoverCloseTimeoutRef.current);
      hoverCloseTimeoutRef.current = null;
    }
    setHoveredId(id);
  }

  function schedulePreviewClose() {
    if (hoverCloseTimeoutRef.current !== null) {
      window.clearTimeout(hoverCloseTimeoutRef.current);
    }
    hoverCloseTimeoutRef.current = window.setTimeout(() => {
      setHoveredId(null);
      hoverCloseTimeoutRef.current = null;
    }, 120);
  }

  if (!hasMarkers) {
    return null;
  }

  return (
    <div className="chat-minimap-column pointer-events-none sticky top-6 z-10 hidden h-[calc(100dvh_-_3.5rem)] max-h-[calc(100dvh_-_3.5rem)] w-auto min-w-0 justify-self-stretch self-start overflow-hidden @container/minimap @min-[64rem]/chat:block @min-[80rem]/chat:block">
      <aside
        aria-label={t("conversationMinimap")}
        className="hidden h-full w-full overflow-hidden @min-[3rem]/minimap:block"
      >
        <div
          className="pointer-events-auto flex h-full max-h-full w-full items-center overflow-x-hidden overflow-y-auto"
          data-testid="conversation-minimap-scroll"
        >
          <div className="relative my-auto ms-3 w-4 shrink-0" style={{ height: markerRailHeight(userItems.length) }}>
            <div
              aria-hidden="true"
              className="conversation-minimap-track absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full"
              data-testid="conversation-minimap-track"
            />
            {userItems.map((item, index) => {
              const preview = previewText(item.text);
              const isActive = activeId === item.id;
              const isHovered = hoveredId === item.id;
              const hoverDistance = hoveredIndex >= 0 ? Math.abs(index - hoveredIndex) : -1;
              const isAdjacent = hoverDistance === 1;
              const isNear = hoverDistance === 2;
              const isFar = hoverDistance === 3;
              const markerOffsetPx = markerOffsetForDistance(hoverDistance);
              const markerStateClass = isHovered
                ? "scale-200 border-primary bg-primary"
                : isActive
                  ? "scale-150 border-primary bg-primary shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-primary)_24%,transparent)]"
                  : isAdjacent
                    ? "scale-125 border-base-content/30 bg-base-content/45"
                    : isNear
                      ? "scale-110 border-base-content/30 bg-base-content/45"
                      : isFar
                        ? "scale-105 border-base-content/30 bg-base-content/45"
                        : "border-base-content/30 bg-base-content/45";
              return (
                <div
                  className="absolute left-1/2"
                  key={item.id}
                  style={{
                    top: markerPosition(index, userItems.length),
                  }}
                >
                  <button
                    ref={(element) => {
                      if (element) {
                        markerButtonsRef.current.set(item.id, element);
                      } else {
                        markerButtonsRef.current.delete(item.id);
                      }
                    }}
                    aria-current={isActive ? "location" : undefined}
                    aria-label={t("jumpToMessage", { preview })}
                    className="relative flex h-7 w-10 -translate-x-[14px] -translate-y-1/2 items-center justify-center rounded-full border-0 bg-transparent p-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    onBlur={() => setHoveredId(null)}
                    onClick={() => jumpTo(item)}
                    onFocus={() => setHoveredId(item.id)}
                    onMouseEnter={() => keepPreviewOpen(item.id)}
                    onMouseLeave={schedulePreviewClose}
                    type="button"
                  >
                    <span className="absolute left-[10px] top-1/2 -translate-y-1/2">
                      <span
                        aria-hidden="true"
                        className={`block size-2 rounded-full border transition-[transform,background-color,box-shadow] duration-200 ease-out ${markerStateClass}`}
                        data-testid={`conversation-minimap-marker-${item.id}`}
                        style={{ transform: `translateX(${markerOffsetPx}px)` }}
                      />
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
      {hoveredId && hoverPosition
        ? createPortal(
            <span
              className="fixed z-[100] w-64 -translate-y-1/2 rounded-box border border-base-300 bg-base-100 px-3 py-2 text-left text-xs text-base-content shadow-xl"
              onMouseEnter={() => keepPreviewOpen(hoveredId)}
              onMouseLeave={schedulePreviewClose}
              role="tooltip"
              style={{ top: hoverPosition.top, left: hoverPosition.left }}
            >
              <span className="block break-words leading-relaxed">
                {previewText(userItems.find((item) => item.id === hoveredId)?.text ?? "")}
              </span>
            </span>,
            document.body,
          )
        : null}
    </div>
  );
}

function previewText(text: string): string {
  const preview = text.replace(/\s+/g, " ").trim();
  const suffix = "...";
  const maxCharacters = 96;
  return preview.length > maxCharacters
    ? `${preview.slice(0, maxCharacters - suffix.length)}${suffix}`
    : preview || "…";
}

function markerPosition(index: number, count: number): string {
  const gap = markerGap(count);
  const centerIndex = (count - 1) / 2;
  const offset = (index - centerIndex) * gap;
  return `calc(50% + ${offset}px)`;
}

function markerRailHeight(count: number): string {
  const markerSpan = (count - 1) * markerGap(count);
  if (markerSpan <= MAX_MARKER_SPAN_PX) {
    return "min(60vh, 520px)";
  }
  return `max(min(60vh, 520px), ${markerSpan + MARKER_RAIL_PADDING_PX}px)`;
}

function markerGap(count: number): number {
  const intervalCount = Math.max(count - 1, 1);
  return Math.max(MIN_MARKER_GAP_PX, Math.min(MAX_MARKER_GAP_PX, MAX_MARKER_SPAN_PX / intervalCount));
}

function markerOffsetForDistance(distance: number): number {
  if (distance < 0 || distance >= HOVER_OFFSET_RADIUS) {
    return 0;
  }
  return Math.round(MAX_HOVER_OFFSET_PX * (1 - distance / HOVER_OFFSET_RADIUS));
}
