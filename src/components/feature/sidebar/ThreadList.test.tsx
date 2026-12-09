// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const useThreadList = vi.hoisted(() => vi.fn());
const archive = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/app-server/hooks", () => ({
  useThreadList,
  useArchiveThread: () => ({ mutateAsync: archive, isPending: false }),
  useThreadActivity: () => ({ status: undefined, waitingForRequest: false }),
  activeThreadListParams: () => ({ archived: false, limit: 8 }),
}));
vi.mock("@/app-server/hooks/useProjects", () => ({ projectThreadListParams: (projectId: string) => ({ projectId }) }));
vi.mock("@/app/thread-read-state", () => ({ useThreadReadState: () => ({ isThreadUnread: () => false }) }));
import { ThreadList } from "./ThreadList";
import { ThreadListRowView, ThreadListView } from "./ThreadListView";

describe("ThreadList", () => {
  afterEach(() => {
    cleanup();
    useThreadList.mockReset();
    archive.mockClear();
  });
  it("renders an empty state when no chats exist", () => {
    useThreadList.mockReturnValue({ data: { data: [] }, isLoading: false, isError: false });
    render(
      <MemoryRouter>
        <ThreadList />
      </MemoryRouter>,
    );
    expect(screen.getByText("No chats yet")).toBeTruthy();
  });
  it("archives the selected chat", () => {
    useThreadList.mockReturnValue({
      data: { data: [{ id: "thread-1", name: "Review", updatedAt: 1 }] },
      isLoading: false,
      isError: false,
    });
    render(
      <MemoryRouter>
        <ThreadList selectedThreadId="thread-1" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Archive Review" }));
    expect(archive).toHaveBeenCalledWith({ threadId: "thread-1" });
  });

  it("delegates archive actions from the isolated list view", () => {
    const onArchive = vi.fn();
    render(
      <MemoryRouter>
        <ThreadListView isLoading={false} isError={false} isFetching={false} isEmpty={false} onRetry={vi.fn()}>
          <ThreadListRowView thread={{ id: "demo", name: "Demo", updatedAt: 1 }} onArchive={onArchive} />
        </ThreadListView>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Archive Demo" }));
    expect(onArchive).toHaveBeenCalledOnce();
    expect(archive).not.toHaveBeenCalled();
  });
});
