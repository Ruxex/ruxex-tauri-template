import { type RefObject, useLayoutEffect, useRef } from "react";

import type { PendingServerRequest } from "@/app-server/event-reducer";
import type { ConversationViewItem } from "@/components/c-pattern/conversation/conversation-model";

const BOTTOM_TOLERANCE_PX = 24;
const MIN_REPLY_SPACE_PX = 32;

function scrollContainerFor(timeline: HTMLElement): HTMLElement {
  return timeline.closest<HTMLElement>("[data-conversation-scroll]") ?? timeline;
}

type UseTimelineAutoScrollOptions = {
  items: ConversationViewItem[];
  pendingRequests: PendingServerRequest[];
  liveStatus?: string;
  timelineRef?: RefObject<HTMLElement | null>;
  onAtBottomChange?: (atBottom: boolean) => void;
};

export function useTimelineAutoScroll({
  items,
  pendingRequests,
  liveStatus,
  timelineRef: suppliedTimelineRef,
  onAtBottomChange,
}: UseTimelineAutoScrollOptions) {
  const internalTimelineRef = useRef<HTMLElement | null>(null);
  const timelineRef = suppliedTimelineRef ?? internalTimelineRef;
  const wasAtBottomRef = useRef(true);
  const previousItemKeysRef = useRef<Set<string> | null>(null);
  const previousContentSignatureRef = useRef<string | null>(null);
  const itemKeys = items.map((item) => `${item.turnId}:${item.id}`);
  const contentSignature = [
    ...items.map((item) => `${item.turnId}:${item.id}:${item.type}:${item.text}`),
    ...pendingRequests.map((request) => `request:${String(request.requestId)}`),
  ].join("\u0000");

  useLayoutEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline) {
      return;
    }
    const scrollContainer = scrollContainerFor(timeline);

    const updateBottomState = () => {
      const isAtBottom =
        scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight <= BOTTOM_TOLERANCE_PX;
      wasAtBottomRef.current = isAtBottom;
      onAtBottomChange?.(isAtBottom);
    };

    updateBottomState();
    scrollContainer.addEventListener("scroll", updateBottomState);
    return () => scrollContainer.removeEventListener("scroll", updateBottomState);
  }, [onAtBottomChange, timelineRef]);

  useLayoutEffect(() => {
    if (liveStatus === "running" || liveStatus === "resynchronizing") {
      return;
    }
    const timeline = timelineRef.current;
    if (!timeline || !items.some((item) => item.type === "agentMessage")) {
      return;
    }
    const replySpace = timeline.querySelector<HTMLElement>("[data-reply-space]");
    if (replySpace) {
      const scrollContainer = scrollContainerFor(timeline);
      const currentReplySpace = Number.parseFloat(replySpace.style.height) || 0;
      const maxScrollWithoutReplySpace =
        scrollContainer.scrollHeight - currentReplySpace - scrollContainer.clientHeight;
      const remainingReplySpace = Math.max(
        MIN_REPLY_SPACE_PX,
        scrollContainer.scrollTop - maxScrollWithoutReplySpace,
      );
      replySpace.style.height = `${remainingReplySpace}px`;
    }
  }, [items, liveStatus, timelineRef]);

  useLayoutEffect(() => {
    const previousItemKeys = previousItemKeysRef.current;
    const previousContentSignature = previousContentSignatureRef.current;
    previousItemKeysRef.current = new Set(itemKeys);
    previousContentSignatureRef.current = contentSignature;

    if (previousItemKeys === null || previousContentSignature === contentSignature) {
      return;
    }

    const addedUserMessage = items.some(
      (item) => item.type === "userMessage" && !previousItemKeys.has(`${item.turnId}:${item.id}`),
    );
    const timeline = timelineRef.current;
    if (!timeline) {
      return;
    }
    const scrollContainer = scrollContainerFor(timeline);

    const replySpace = timeline.querySelector<HTMLElement>("[data-reply-space]");
    if (addedUserMessage) {
      const hasScrollableContent =
        scrollContainer.scrollHeight - scrollContainer.clientHeight > BOTTOM_TOLERANCE_PX;
      if (!hasScrollableContent) {
        wasAtBottomRef.current = true;
        onAtBottomChange?.(true);
        return;
      }

      const latestUserMessage = [...items].reverse().find((item) => item.type === "userMessage");
      const target = latestUserMessage
        ? [...timeline.querySelectorAll<HTMLElement>("[data-conversation-item-id]")].find(
            (element) => element.dataset.conversationItemId === latestUserMessage.id,
          )
        : null;

      if (target && replySpace) {
        replySpace.style.height = `${scrollContainer.clientHeight / 3}px`;
      }

      if (target) {
        const top =
          scrollContainer.scrollTop + target.getBoundingClientRect().top - scrollContainer.getBoundingClientRect().top;
        if (typeof scrollContainer.scrollTo === "function") {
          scrollContainer.scrollTo({ behavior: "smooth", top });
        } else {
          scrollContainer.scrollTop = top;
        }
      }
      wasAtBottomRef.current = false;
      onAtBottomChange?.(false);
      return;
    }

    if (!wasAtBottomRef.current) {
      return;
    }

    if (typeof scrollContainer.scrollTo === "function") {
      scrollContainer.scrollTo({
        behavior: "smooth",
        top: scrollContainer.scrollHeight,
      });
    } else {
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
    }
    wasAtBottomRef.current = true;
  }, [contentSignature, itemKeys, items, onAtBottomChange, timelineRef]);

  return timelineRef;
}
