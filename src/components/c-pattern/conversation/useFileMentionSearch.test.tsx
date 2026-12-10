// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestAppServerMethod = vi.hoisted(() => vi.fn());
vi.mock("@/app-server/api", () => ({ requestAppServerMethod }));

import { useFileMentionSearch } from "./useFileMentionSearch";

function file(path: string) {
  return {
    root: "/workspace/project",
    path,
    match_type: "file" as const,
    file_name: path.split("/").at(-1) ?? path,
    score: 100,
    indices: null,
  };
}

describe("useFileMentionSearch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    requestAppServerMethod.mockReset();
    requestAppServerMethod.mockResolvedValue({ response: { files: [file("src/main.rs")] } });
  });

  it("debounces a fuzzy file search for the requested workspace", async () => {
    const { result } = renderHook(() => useFileMentionSearch("/workspace/project", "src/main"));

    expect(requestAppServerMethod).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(119));
    expect(requestAppServerMethod).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(result.current.files).toEqual([file("src/main.rs")]);

    expect(requestAppServerMethod).toHaveBeenCalledWith(
      "fuzzyFileSearch",
      expect.objectContaining({ query: "src/main", roots: ["/workspace/project"] }),
    );
    const params = requestAppServerMethod.mock.calls[0]?.[1];
    expect(typeof params?.cancellationToken).toBe("string");
  });

  it("does not search without a root or a non-empty query", async () => {
    const initialProps: { root: string | null; query: string | null } = { root: null, query: "src" };
    const { rerender } = renderHook(
      ({ root, query }: { root: string | null; query: string | null }) => useFileMentionSearch(root, query),
      { initialProps },
    );

    await act(async () => vi.advanceTimersByTimeAsync(300));
    rerender({ root: "/workspace/project", query: "" });
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(requestAppServerMethod).not.toHaveBeenCalled();
  });

  it("uses the new root after the search workspace changes", async () => {
    const { rerender } = renderHook(
      ({ root }: { root: string }) => useFileMentionSearch(root, "readme"),
      { initialProps: { root: "/workspace/first" } },
    );

    await act(async () => vi.advanceTimersByTimeAsync(120));
    rerender({ root: "/workspace/second" });
    await act(async () => vi.advanceTimersByTimeAsync(120));

    const searchCalls = requestAppServerMethod.mock.calls.filter(([, params]) => params.query !== "");
    expect(searchCalls.map(([, params]) => params.roots)).toEqual([
      ["/workspace/first"],
      ["/workspace/second"],
    ]);
  });

  it("does not let a slower prior query replace the latest results", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    requestAppServerMethod.mockImplementation((_method: string, params: { query: string }) => {
      if (params.query === "old") {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({ response: { files: [file("new-result.ts")] } });
    });
    const { result, rerender } = renderHook(
      ({ query }: { query: string }) => useFileMentionSearch("/workspace/project", query),
      { initialProps: { query: "old" } },
    );

    await act(async () => vi.advanceTimersByTimeAsync(120));
    rerender({ query: "new" });
    await act(async () => vi.advanceTimersByTimeAsync(120));
    expect(result.current.files).toEqual([file("new-result.ts")]);

    await act(async () => {
      resolveFirst?.({ response: { files: [file("old-result.ts")] } });
      await Promise.resolve();
    });
    expect(result.current.files).toEqual([file("new-result.ts")]);
  });

  it("returns request failures to the palette", async () => {
    requestAppServerMethod.mockRejectedValue(new Error("search unavailable"));
    const { result } = renderHook(() => useFileMentionSearch("/workspace/project", "src"));

    await act(async () => vi.advanceTimersByTimeAsync(120));
    expect(result.current.error?.message).toBe("search unavailable");
  });
});
