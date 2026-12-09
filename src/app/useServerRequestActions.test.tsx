// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const resolveServerRequest = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const rejectServerRequestWithMessage = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/app-server/api", () => ({ resolveServerRequest, rejectServerRequestWithMessage }));

import { useServerRequestActions } from "./useServerRequestActions";

describe("useServerRequestActions", () => {
  it("forwards responses and rejections to the app server", async () => {
    const { result } = renderHook(() => useServerRequestActions());
    await result.current.resolve(42, { approved: true });
    await result.current.reject("request-1", "Declined");
    expect(resolveServerRequest).toHaveBeenCalledWith(42, { approved: true });
    expect(rejectServerRequestWithMessage).toHaveBeenCalledWith("request-1", "Declined");
  });
});
