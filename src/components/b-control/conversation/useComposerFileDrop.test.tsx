// @vitest-environment jsdom

import { act, cleanup, render, renderHook } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const subscribeToDrop = vi.hoisted(() => vi.fn());
const isTauriRuntime = vi.hoisted(() => vi.fn(() => true));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: isTauriRuntime }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: subscribeToDrop }),
}));

import { useComposerFileDrop } from "./useComposerFileDrop";

afterEach(() => {
  cleanup();
  subscribeToDrop.mockReset();
  isTauriRuntime.mockReset().mockReturnValue(true);
});

describe("useComposerFileDrop", () => {
  it("shows drag state only while files are over the composer", async () => {
    let emit: ((event: { payload: unknown }) => void) | undefined;
    subscribeToDrop.mockImplementation((handler) => {
      emit = handler;
      return Promise.resolve(() => undefined);
    });
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
    const composer = createRef<HTMLDivElement>();
    const onDrop = vi.fn();
    const { result } = renderHook(() => useComposerFileDrop(composer, onDrop));
    render(<div ref={composer} />);
    const element = composer.current;
    if (!element) throw new Error("Expected composer element");
    element.getBoundingClientRect = () => ({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 300,
      bottom: 150,
      width: 200,
      height: 100,
      toJSON: () => ({}),
    });
    await act(async () => Promise.resolve());

    act(() => emit?.({ payload: { type: "enter", paths: ["/tmp/a"], position: { x: 300, y: 160 } } }));
    act(() => emit?.({ payload: { type: "over", position: { x: 300, y: 160 } } }));
    expect(result.current).toBe(true);
    act(() => emit?.({ payload: { type: "over", position: { x: 900, y: 160 } } }));
    expect(result.current).toBe(false);
  });

  it("forwards dropped paths only when a non-empty file drop ends inside the composer", async () => {
    let emit: ((event: { payload: unknown }) => void) | undefined;
    subscribeToDrop.mockImplementation((handler) => {
      emit = handler;
      return Promise.resolve(() => undefined);
    });
    const composer = createRef<HTMLDivElement>();
    const onDrop = vi.fn();
    const { result } = renderHook(() => useComposerFileDrop(composer, onDrop));
    render(<div ref={composer} />);
    const element = composer.current;
    if (!element) throw new Error("Expected composer element");
    element.getBoundingClientRect = () => ({
      x: 10,
      y: 10,
      left: 10,
      top: 10,
      right: 110,
      bottom: 110,
      width: 100,
      height: 100,
      toJSON: () => ({}),
    });
    await act(async () => Promise.resolve());

    act(() => emit?.({ payload: { type: "drop", paths: ["/tmp/report.pdf"], position: { x: 80, y: 80 } } }));
    expect(onDrop).toHaveBeenCalledWith(["/tmp/report.pdf"]);
    expect(result.current).toBe(false);
    onDrop.mockClear();
    act(() => emit?.({ payload: { type: "drop", paths: ["/tmp/outside.pdf"], position: { x: 500, y: 500 } } }));
    act(() => emit?.({ payload: { type: "drop", paths: [], position: { x: 80, y: 80 } } }));
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("clears drag state when the native drag leaves or is cancelled", async () => {
    let emit: ((event: { payload: unknown }) => void) | undefined;
    subscribeToDrop.mockImplementation((handler) => {
      emit = handler;
      return Promise.resolve(() => undefined);
    });
    const composer = createRef<HTMLDivElement>();
    const onDrop = vi.fn();
    const { result } = renderHook(() => useComposerFileDrop(composer, onDrop));
    render(<div ref={composer} />);
    const element = composer.current;
    if (!element) throw new Error("Expected composer element");
    element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      toJSON: () => ({}),
    });
    await act(async () => Promise.resolve());

    act(() => emit?.({ payload: { type: "enter", paths: [], position: { x: 20, y: 20 } } }));
    act(() => emit?.({ payload: { type: "over", position: { x: 20, y: 20 } } }));
    expect(result.current).toBe(false);
    act(() => emit?.({ payload: { type: "enter", paths: ["/tmp/a"], position: { x: 20, y: 20 } } }));
    expect(result.current).toBe(true);
    act(() => emit?.({ payload: { type: "leave" } }));
    expect(result.current).toBe(false);
  });

  it("prevents the browser from opening dropped files when native Tauri handling is unavailable", async () => {
    isTauriRuntime.mockReturnValue(false);
    const composer = createRef<HTMLDivElement>();
    const onDrop = vi.fn();
    renderHook(() => useComposerFileDrop(composer, onDrop));
    await act(async () => Promise.resolve());

    const dragOver = new Event("dragover", { cancelable: true });
    Object.defineProperty(dragOver, "dataTransfer", { value: { types: ["Files"] } });
    const drop = new Event("drop", { cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"] } });
    window.dispatchEvent(dragOver);
    window.dispatchEvent(drop);

    expect(dragOver.defaultPrevented).toBe(true);
    expect(drop.defaultPrevented).toBe(true);
    expect(subscribeToDrop).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();
  });
});
