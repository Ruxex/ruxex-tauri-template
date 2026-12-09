// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ conversation: {} as Record<string, unknown>, retry: vi.fn() }));
vi.mock("@/app/branding-context", () => ({ useBranding: () => null }));
vi.mock("@/app-server/api", () => ({ resolveServerRequest: vi.fn(), rejectServerRequestWithMessage: vi.fn() }));
vi.mock("@/app-server/hooks", () => ({
  useAppServerEvents: () => ({ threads: {}, pendingServerRequests: {}, connected: true }),
  useRetainThreadState: vi.fn(),
  useThreadConversation: () => state.conversation,
}));
vi.mock("@/components/c-pattern/chats/ChatActivityTimeline", () => ({
  ChatActivityTimeline: () => <div>Conversation timeline</div>,
}));

import { SubagentConversationPane } from "./SubagentConversationPane";

describe("SubagentConversationPane", () => {
  beforeEach(() => {
    state.retry.mockReset().mockResolvedValue(undefined);
    state.conversation = {
      isLoading: false,
      isPending: false,
      isError: false,
      isFetching: false,
      resync: state.retry,
    };
  });
  afterEach(cleanup);

  it("shows a loading state while the conversation loads", () => {
    state.conversation.isLoading = true;
    render(<SubagentConversationPane threadId="thread-1" />);
    expect(screen.getByText("Loading subagent…")).toBeTruthy();
  });

  it("allows a failed conversation to be retried", () => {
    state.conversation.isError = true;
    render(<SubagentConversationPane threadId="thread-1" />);
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("renders the conversation timeline after loading", () => {
    state.conversation.data = { turns: { data: [] }, items: { data: [] }, thread: { status: { type: "idle" } } };
    render(<SubagentConversationPane threadId="thread-1" />);
    expect(screen.getByText("Conversation timeline")).toBeTruthy();
  });
});
